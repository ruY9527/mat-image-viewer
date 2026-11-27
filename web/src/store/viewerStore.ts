import { create } from 'zustand';
import { channelCount, squeezeShape } from '../core/dimensionDetector';
import { ImageProcessor, type RenderResult } from '../core/imageProcessor';
import { ensureVariableLoaded } from '../core/matReader';
import { mapDisplayToSource } from '../core/resizer';
import { defaultRgbBands } from '../core/rgbComposer';
import { matFileBytes, numericValue, type MatVariable } from '../types/mat';
import { DEFAULT_SETTINGS, type ViewerSettings } from '../types/settings';
import {
  parserClient,
  type CachedMatFile,
  type MatInput,
} from '../workers/parserClient';

export type { CachedMatFile, MatInput } from '../workers/parserClient';
export type MatInputCollection = Iterable<MatInput> | AsyncIterable<MatInput>;

export interface LoadFilesOptions {
  notice?: string;
}

export interface SpectrumRequest {
  x: number;
  y: number;
  token: number;
}

export interface PixelInspection {
  displayX: number;
  displayY: number;
  x: number;
  y: number;
  values: number[];
  value: number;
  /**
   * BUG-03：复数信息用显式可选字段承载。
   * 之前用 `typeof value === 'string'` 判断复数，会把 RGB 的 "r, g, b" 拼接串误判成复数。
   */
  complexText?: string;
}

export interface ViewerState {
  files: CachedMatFile[];
  currentFileId: string | null;
  currentVariableName: string | null;
  settings: ViewerSettings;
  result: RenderResult | null;
  loading: boolean;
  loadingName: string | null;
  error: string | null;
  notice: string | null;
  cacheBytes: number;
  cacheLimitBytes: number;
  pixel: PixelInspection | null;
  /** 最近一次「右键取谱」请求；SpectrumPanel 消费后自增 token 表示已处理。 */
  spectrumRequest: SpectrumRequest | null;
  loadFiles: (inputs: MatInputCollection, options?: LoadFilesOptions) => Promise<void>;
  selectFile: (id: string) => Promise<void>;
  selectVariable: (name: string) => Promise<void>;
  updateSettings: (patch: Partial<ViewerSettings>) => void;
  inspectPixel: (x: number, y: number) => void;
  /** 右键画布：定位该像素并请求光谱面板追加采样点。 */
  requestSpectrum: (x: number, y: number) => void;
  /** 打开/关闭光谱面板（右键取谱时自动打开）。 */
  setSpectrumOpen: (open: boolean) => void;
  spectrumOpen: boolean;
  clearInspection: () => void;
  clearError: () => void;
  clearCache: () => void;
  setCacheLimit: (bytes: number) => void;
  /** 外部核心流程（如批量导出）懒加载后，以同一 LRU 口径重新对账。 */
  reconcileCache: () => void;
}

const SETTINGS_KEY = 'mat-image-viewer:settings:v1';
const DEFAULT_CACHE_LIMIT = 512 * 1024 * 1024;

function readSettings(): ViewerSettings {
  try {
    if (typeof globalThis.localStorage === 'undefined') return { ...DEFAULT_SETTINGS };
    const stored = globalThis.localStorage.getItem(SETTINGS_KEY);
    if (!stored) return { ...DEFAULT_SETTINGS };
    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...parsed } as ViewerSettings;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function persistSettings(settings: ViewerSettings): void {
  try {
    if (typeof globalThis.localStorage === 'undefined') return;
    globalThis.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // 隐私模式或存储配额不足时仍保持当前会话可用。
  }
}

function isImageLike(variable: MatVariable): boolean {
  const shape = squeezeShape(variable.shape);
  return (shape.length === 2 || shape.length === 3)
    && shape.every((size) => Number.isFinite(size) && size > 0);
}

function clampBand(value: number, channels: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(channels - 1, Math.trunc(value)));
}

function clampSettings(settings: ViewerSettings, variable?: MatVariable): ViewerSettings {
  let channels = 1;
  if (variable) {
    try {
      channels = Math.max(1, channelCount(variable.shape, settings.dimension_mode));
    } catch {
      channels = 1;
    }
  }
  let red = clampBand(settings.red_band, channels);
  let green = clampBand(settings.green_band, channels);
  let blue = clampBand(settings.blue_band, channels);
  // BUG-04：窄波段数据把 20/10/5 全部 clamp 成同一个波段后，RGB 合成会退化成灰度。
  // 一旦三者重合，就按通道数重新给出互不相同的默认波段。
  if (channels >= 3 && red === green && green === blue) {
    [red, green, blue] = defaultRgbBands(channels);
  }
  return {
    ...settings,
    band_index: clampBand(settings.band_index, channels),
    red_band: red,
    green_band: green,
    blue_band: blue,
    output_width: Number.isFinite(settings.output_width)
      ? Math.max(1, Math.min(16384, Math.trunc(settings.output_width)))
      : DEFAULT_SETTINGS.output_width,
    output_height: Number.isFinite(settings.output_height)
      ? Math.max(1, Math.min(16384, Math.trunc(settings.output_height)))
      : DEFAULT_SETTINGS.output_height,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 复数像元展示成 `real + imagi`，两端都按 6 位有效小数收敛。 */
function formatComplex(real: number, imaginary: number): string {
  const signed = `${imaginary < 0 ? '' : '+'}${imaginary.toPrecision(6)}`;
  return `${real.toPrecision(6)} ${signed}i`;
}

let requestSequence = 0;
let recencySequence = 0;
let spectrumToken = 0;
const recency = new Map<string, number>();
let processor = new ImageProcessor();

export const useViewerStore = create<ViewerState>()((set, get) => {
  const touch = (fileId: string): void => {
    recencySequence += 1;
    recency.set(fileId, recencySequence);
  };

  const release = (fileId: string): void => {
    recency.delete(fileId);
    void parserClient.release(fileId).catch(() => {
      // Worker 已终止或已释放时，本地缓存仍应立即回收。
    });
  };

  /** 以 matFileBytes 为唯一口径重算，并逐出最旧的非当前文件。 */
  const refreshCache = (): void => {
    const state = get();
    let files = state.files;
    let currentFileId = state.currentFileId;
    let currentVariableName = state.currentVariableName;
    let result = state.result;
    let pixel = state.pixel;
    let cacheBytes = files.reduce((total, file) => total + matFileBytes(file), 0);

    while (cacheBytes > state.cacheLimitBytes && files.length > 0) {
      const nonCurrent = files.filter((file) => file.id !== currentFileId);
      const candidates = nonCurrent.length > 0 ? nonCurrent : files;
      const victim = candidates.reduce((oldest, file) =>
        (recency.get(file.id) ?? 0) < (recency.get(oldest.id) ?? 0) ? file : oldest,
      );
      files = files.filter((file) => file.id !== victim.id);
      release(victim.id);
      if (victim.id === currentFileId) {
        currentFileId = null;
        currentVariableName = null;
        result = null;
        pixel = null;
        processor = new ImageProcessor();
      }
      cacheBytes = files.reduce((total, file) => total + matFileBytes(file), 0);
    }
    set({ files, currentFileId, currentVariableName, result, pixel, cacheBytes });
  };

  const prepareRender = async (variable: MatVariable, token: number) => {
    await ensureVariableLoaded(variable);
    if (token !== requestSequence) return null;
    const settings = clampSettings(get().settings, variable);
    return { settings, result: processor.render(variable, settings) };
  };

  const fail = (token: number, message: string): void => {
    if (token !== requestSequence) return;
    set({ loading: false, loadingName: null, error: message });
  };

  return {
    files: [],
    currentFileId: null,
    currentVariableName: null,
    settings: readSettings(),
    result: null,
    loading: false,
    loadingName: null,
    error: null,
    notice: null,
    cacheBytes: 0,
    cacheLimitBytes: DEFAULT_CACHE_LIMIT,
    pixel: null,
    spectrumOpen: false,
    spectrumRequest: null,

    loadFiles: async (inputs, options) => {
      const token = ++requestSequence;
      set({ loading: true, loadingName: null, error: null, notice: options?.notice ?? null });
      const failures: string[] = [];

      for await (const input of inputs) {
        if (token !== requestSequence) return;
        set({ loadingName: input.name });
        let file: CachedMatFile | undefined;
        try {
          file = await parserClient.parse(input);
          if (token !== requestSequence) {
            release(file.id);
            return;
          }
          const variable = file.variables.find(isImageLike);
          if (!variable) throw new Error('没有可显示的 2D / 3D 图像变量');
          const prepared = await prepareRender(variable, token);
          if (!prepared) {
            release(file.id);
            return;
          }
          set((state) => ({
            files: [...state.files, file!],
            currentFileId: file!.id,
            currentVariableName: variable.name,
            settings: prepared.settings,
            result: prepared.result,
            pixel: null,
          }));
          persistSettings(prepared.settings);
          touch(file.id);
          refreshCache();
        } catch (error) {
          if (token !== requestSequence) {
            if (file) release(file.id);
            return;
          }
          // 解析成功但懒加载/渲染失败时仍保留文件，且不覆盖上一张有效图像。
          if (file && !get().files.some((item) => item.id === file!.id)) {
            set((state) => ({ files: [...state.files, file!] }));
            touch(file.id);
            refreshCache();
          }
          failures.push(`${input.name}：${errorMessage(error)}`);
        }
      }

      if (token === requestSequence) {
        set({
          loading: false,
          loadingName: null,
          error: failures.length > 0 ? failures.join('；') : null,
        });
      }
    },

    selectFile: async (id) => {
      const token = ++requestSequence;
      const file = get().files.find((item) => item.id === id);
      if (!file) {
        fail(token, '所选文件已不在缓存中');
        return;
      }
      const variable = file.variables.find((item) =>
        item.name === get().currentVariableName && file.id === get().currentFileId,
      ) ?? file.variables.find(isImageLike);
      if (!variable) {
        fail(token, `文件 ${file.name} 没有可显示的 2D / 3D 图像变量`);
        return;
      }
      set({ loading: true, loadingName: file.name, error: null });
      try {
        const prepared = await prepareRender(variable, token);
        if (!prepared) {
          if (get().files.some((item) => item.id === id)) refreshCache();
          return;
        }
        set({
          currentFileId: id,
          currentVariableName: variable.name,
          settings: prepared.settings,
          result: prepared.result,
          loading: false,
          loadingName: null,
          error: null,
          pixel: null,
        });
        persistSettings(prepared.settings);
        touch(id);
        refreshCache();
      } catch (error) {
        fail(token, `加载 ${file.name} / ${variable.name} 失败：${errorMessage(error)}`);
      }
    },

    selectVariable: async (name) => {
      const token = ++requestSequence;
      const state = get();
      const file = state.files.find((item) => item.id === state.currentFileId);
      const variable = file?.variables.find((item) => item.name === name);
      if (!file || !variable) {
        fail(token, `当前文件中不存在变量 ${name}`);
        return;
      }
      set({ loading: true, loadingName: name, error: null });
      try {
        const prepared = await prepareRender(variable, token);
        if (!prepared) {
          refreshCache();
          return;
        }
        set({
          currentVariableName: name,
          settings: prepared.settings,
          result: prepared.result,
          loading: false,
          loadingName: null,
          error: null,
          pixel: null,
        });
        persistSettings(prepared.settings);
        touch(file.id);
        refreshCache();
      } catch (error) {
        fail(token, `加载变量 ${name} 失败：${errorMessage(error)}`);
      }
    },

    updateSettings: (patch) => {
      const state = get();
      const file = state.files.find((item) => item.id === state.currentFileId);
      const variable = file?.variables.find((item) => item.name === state.currentVariableName);
      const settings = clampSettings({ ...state.settings, ...patch }, variable);
      let result = state.result;
      try {
        if (variable?.data) result = processor.render(variable, settings);
        set({ settings, result, error: null, pixel: null });
      } catch (error) {
        set({ settings, error: `渲染设置无效：${errorMessage(error)}`, pixel: null });
      }
      persistSettings(settings);
    },

    inspectPixel: (x, y) => {
      const state = get();
      const result = state.result;
      if (!result || !Number.isFinite(x) || !Number.isFinite(y)
        || x < 0 || y < 0 || x >= result.raster.width || y >= result.raster.height) {
        set({ pixel: null });
        return;
      }
      const [sourceX, sourceY] = mapDisplayToSource(
        x,
        y,
        result.raster.width,
        result.raster.height,
        result.sourceWidth,
        result.sourceHeight,
      );
      const values = result.bandsUsed.map((band) => result.view.sample(sourceY, sourceX, band));
      // BUG-03：只有真实存在虚部时才给出复数字段，RGB 的三个通道值不再被当成复数。
      const variable = selectCurrentVariable(state);
      const complexText = variable?.imag && variable.data
        ? formatComplex(
          numericValue(variable.data, result.view.index(sourceY, sourceX, result.bandsUsed[0])),
          variable.imag[result.view.index(sourceY, sourceX, result.bandsUsed[0])],
        )
        : undefined;
      set({
        pixel: {
          displayX: x,
          displayY: y,
          x: sourceX,
          y: sourceY,
          values,
          value: values[0],
          ...(complexText ? { complexText } : {}),
        },
      });
    },

    clearInspection: () => set({ pixel: null }),

    requestSpectrum: (x, y) => {
      const state = get();
      state.inspectPixel(x, y);
      if (!get().pixel) return;
      // 右键取谱：定位到该像元并立刻请求光谱面板追加采样点（面板未开时自动打开）。
      set({
        spectrumOpen: true,
        spectrumRequest: { x: get().pixel!.x, y: get().pixel!.y, token: (spectrumToken += 1) },
      });
    },
    setSpectrumOpen: (open) => set({ spectrumOpen: open }),

    clearError: () => set({ error: null }),

    clearCache: () => {
      requestSequence += 1;
      for (const file of get().files) release(file.id);
      recency.clear();
      processor = new ImageProcessor();
      set({
        files: [],
        currentFileId: null,
        currentVariableName: null,
        result: null,
        loading: false,
        loadingName: null,
        error: null,
        notice: null,
        cacheBytes: 0,
        pixel: null,
        spectrumRequest: null,
      });
    },

    setCacheLimit: (bytes) => {
      const cacheLimitBytes = Number.isFinite(bytes) ? Math.max(0, Math.trunc(bytes)) : 0;
      set({ cacheLimitBytes });
      refreshCache();
    },
    reconcileCache: () => refreshCache(),
  };
});

export const selectCurrentFile = (state: ViewerState): CachedMatFile | undefined =>
  state.files.find((file) => file.id === state.currentFileId);

export const selectCurrentVariable = (state: ViewerState): MatVariable | undefined =>
  selectCurrentFile(state)?.variables.find((variable) => variable.name === state.currentVariableName);
