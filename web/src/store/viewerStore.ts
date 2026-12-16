import { create } from 'zustand';
import { computeCubeMetrics, type CompareMetrics, type Cube } from '../core/compareMetrics';
import { HwcView, logicalShape, squeezeShape } from '../core/dimensionDetector';
import { ImageProcessor, type RenderResult } from '../core/imageProcessor';
import { normalizeInsetBox, type InsetBox } from '../core/insetComposer';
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

export type CompareMode = 'SIDE_BY_SIDE' | 'SWIPE' | 'DIFF';

export interface CompareState {
  enabled: boolean;
  mode: CompareMode;
  secondaryFileId: string | null;
  secondaryVariableName: string | null;
  secondaryResult: RenderResult | null;
  sharedScale: boolean;
  diffGain: number;
  dataRange: 'AUTO' | number;
  ergasRatio: number;
  splitRatio: number;
  metrics: CompareMetrics | null;
  /** 记忆化键：仅在 A/B 数据源、维度布局、Data Range、ERGAS Ratio 变化时重算指标。 */
  metricsKey: string;
}

export interface LoadFilesOptions {
  notice?: string;
}

export interface SpectrumRequest {
  x: number;
  y: number;
  token: number;
}

export interface RoiRequest {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  token: number;
}

export interface RoiRect {
  id: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  color: string;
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

export type ViewerTool = 'pan' | 'inset';
export type InsetDraft = Pick<InsetBox, 'x0' | 'y0' | 'x1' | 'y1'>
  & Partial<Omit<InsetBox, 'id' | 'x0' | 'y0' | 'x1' | 'y1'>>;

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
  /** 最近一次画布 ROI 框选（已换算为原始像元坐标）；SpectrumPanel 消费后绘制曲线。 */
  roiRequest: RoiRequest | null;
  /** 画布上叠加的 ROI 矩形（原始像元坐标）。 */
  roiRects: RoiRect[];
  setRoiRects: (rects: RoiRect[]) => void;
  loadFiles: (inputs: MatInputCollection, options?: LoadFilesOptions) => Promise<void>;
  selectFile: (id: string) => Promise<void>;
  selectVariable: (name: string) => Promise<void>;
  updateSettings: (patch: Partial<ViewerSettings>) => void;
  inspectPixel: (x: number, y: number) => void;
  /** 右键画布：定位该像素并请求光谱面板追加采样点。 */
  requestSpectrum: (x: number, y: number) => void;
  /** 打开/关闭光谱面板（右键取谱时自动打开）。 */
  setSpectrumOpen: (open: boolean) => void;
  /** 画布 Shift+拖拽框选 ROI：显示坐标 → 原始像元坐标后发出请求。 */
  requestRoi: (x0: number, y0: number, x1: number, y1: number) => void;
  spectrumOpen: boolean;
  activeTool: ViewerTool;
  insets: InsetBox[];
  insetsEnabled: boolean;
  setActiveTool: (tool: ViewerTool) => void;
  setInsetsEnabled: (enabled: boolean) => void;
  addInset: (draft: InsetDraft) => InsetBox | null;
  updateInset: (id: string, patch: Partial<Omit<InsetBox, 'id'>>) => void;
  removeInset: (id: string) => void;
  clearInsets: () => void;
  clearInspection: () => void;
  clearError: () => void;
  clearCache: () => void;
  setCacheLimit: (bytes: number) => void;
  /** 外部核心流程（如批量导出）懒加载后，以同一 LRU 口径重新对账。 */
  reconcileCache: () => void;

  compare: CompareState;
  toggleCompare: () => void;
  setCompareMode: (mode: CompareMode) => void;
  selectSecondarySource: (fileId: string, variableName: string) => Promise<void>;
  swapCompareSources: () => Promise<void>;
  updateCompareOptions: (
    patch: Partial<Omit<CompareState, 'metrics' | 'metricsKey' | 'secondaryResult'>>,
  ) => void;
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
  return (shape.length === 2 || shape.length === 3 || shape.length === 4)
    && shape.every((size) => Number.isFinite(size) && size > 0);
}

function clampBand(value: number, channels: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(channels - 1, Math.trunc(value)));
}

function clampSettings(settings: ViewerSettings, variable?: MatVariable): ViewerSettings {
  let channels = 1;
  let frames = 1;
  if (variable) {
    try {
      const logical = logicalShape(variable.shape, settings.dimension_mode);
      channels = Math.max(1, logical.channels);
      frames = Math.max(1, logical.frames);
    } catch {
      channels = 1;
      frames = 1;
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
  const gamma = Number.isFinite(settings.gamma)
    ? Math.max(0.2, Math.min(3, Math.round(settings.gamma * 20) / 20))
    : DEFAULT_SETTINGS.gamma;
  const finiteOrNull = (value: number | null) => (
    value === null || !Number.isFinite(value) ? null : value
  );
  return {
    ...settings,
    gamma,
    manualMin: finiteOrNull(settings.manualMin),
    manualMax: finiteOrNull(settings.manualMax),
    percentileLow: Math.max(0, Math.min(99.9, Number(settings.percentileLow) || 2)),
    percentileHigh: Math.max(0.1, Math.min(100, Number(settings.percentileHigh) || 98)),
    band_index: clampBand(settings.band_index, channels),
    frame_index: clampBand(settings.frame_index, frames),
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
let roiToken = 0;
let insetSequence = 0;
const recency = new Map<string, number>();
let processor = new ImageProcessor();
let compareProcessor = new ImageProcessor();

const DEFAULT_COMPARE: CompareState = {
  enabled: false,
  mode: 'SIDE_BY_SIDE',
  secondaryFileId: null,
  secondaryVariableName: null,
  secondaryResult: null,
  sharedScale: true,
  diffGain: 1,
  dataRange: 'AUTO',
  ergasRatio: 4,
  splitRatio: 0.5,
  metrics: null,
  metricsKey: '',
};

/** 以通道优先布局导出原始 HWC 数据，避免归一化/Resize 污染科研指标。 */
function cubeFromView(view: HwcView): Cube {
  const size = view.width * view.height;
  const data = new Float64Array(size * view.channels);
  for (let channel = 0; channel < view.channels; channel += 1) {
    for (let y = 0; y < view.height; y += 1) {
      for (let x = 0; x < view.width; x += 1) {
        data[channel * size + y * view.width + x] = view.sample(y, x, channel);
      }
    }
  }
  return { data, width: view.width, height: view.height, channels: view.channels };
}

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
    set({
      files, currentFileId, currentVariableName, result, pixel, cacheBytes,
      ...(result === null ? { insets: [], activeTool: 'pan' as ViewerTool } : {}),
    });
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

  const recomputeCompare = (state: ViewerState): CompareState => {
    const primary = state.result;
    const secondary = state.compare.secondaryResult;
    const key = [
      state.currentFileId, state.currentVariableName,
      state.compare.secondaryFileId, state.compare.secondaryVariableName,
      state.settings.dimension_mode, state.settings.complex_mode,
      primary?.view.frameIndex, secondary?.view.frameIndex,
      primary?.view.width, primary?.view.height, primary?.view.channels,
      secondary?.view.width, secondary?.view.height, secondary?.view.channels,
      state.compare.dataRange, state.compare.ergasRatio,
    ].join('|');
    if (key === state.compare.metricsKey) return state.compare;
    if (!primary || !secondary) {
      return { ...state.compare, metricsKey: key, metrics: null };
    }
    const dataRange = state.compare.dataRange === 'AUTO'
      ? undefined
      : state.compare.dataRange;
    const metrics = computeCubeMetrics(
      cubeFromView(primary.view),
      cubeFromView(secondary.view),
      dataRange,
      state.compare.ergasRatio,
    );
    return { ...state.compare, metrics, metricsKey: key };
  };

  const syncCompare = (): void => {
    set((state) => ({ compare: recomputeCompare(state) }));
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
    roiRequest: null,
    roiRects: [],
    activeTool: 'pan',
    insets: [],
    insetsEnabled: true,
    compare: DEFAULT_COMPARE,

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
          if (!variable) throw new Error('没有可显示的 2D / 3D / 4D 图像变量');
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
            roiRequest: null,
            roiRects: [],
            insets: [],
            activeTool: 'pan',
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
        fail(token, `文件 ${file.name} 没有可显示的 2D / 3D / 4D 图像变量`);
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
          roiRequest: null,
          roiRects: [],
          insets: [],
          activeTool: 'pan',
        });
        persistSettings(prepared.settings);
        touch(id);
        refreshCache();
        syncCompare();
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
          roiRequest: null,
          roiRects: [],
          insets: [],
          activeTool: 'pan',
        });
        persistSettings(prepared.settings);
        touch(file.id);
        refreshCache();
        syncCompare();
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
      let compare = state.compare;
      try {
        if (variable?.data) result = processor.render(variable, settings);
        if (patch.frame_index !== undefined && compare.secondaryResult) {
          const secondaryVariable = state.files
            .find((item) => item.id === compare.secondaryFileId)?.variables
            .find((item) => item.name === compare.secondaryVariableName);
          if (secondaryVariable?.data) {
            compare = {
              ...compare,
              secondaryResult: compareProcessor.render(
                secondaryVariable, clampSettings(settings, secondaryVariable),
              ),
            };
          }
        }
        const next = { ...state, settings, result, compare };
        set({ settings, result, compare: recomputeCompare(next), error: null, pixel: null });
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
      if (state.activeTool === 'inset') return;
      state.inspectPixel(x, y);
      if (!get().pixel) return;
      // 右键取谱：定位到该像元并立刻请求光谱面板追加采样点（面板未开时自动打开）。
      set({
        spectrumOpen: true,
        spectrumRequest: { x: get().pixel!.x, y: get().pixel!.y, token: (spectrumToken += 1) },
      });
    },
    setSpectrumOpen: (open) => set({ spectrumOpen: open }),

    // 按 id 去重：React StrictMode 下状态更新函数可能执行两次，避免叠加重复矩形。
    setRoiRects: (rects) => set({
      roiRects: rects.filter((rect, index, all) => (
        all.findIndex((item) => item.id === rect.id) === index
      )),
    }),

    setActiveTool: (tool) => set((state) => ({
      activeTool: tool,
      insetsEnabled: tool === 'inset' ? true : state.insetsEnabled,
      spectrumOpen: tool === 'inset' ? false : state.spectrumOpen,
    })),
    setInsetsEnabled: (enabled) => set({ insetsEnabled: enabled }),

    addInset: (draft) => {
      const state = get();
      const result = state.result;
      if (!result) return null;
      if (state.insets.length >= 2) {
        set({ notice: '最多支持 2 个放大框，请先删除一个。' });
        return null;
      }
      const index = state.insets.length;
      const box = normalizeInsetBox({
        id: `inset-${(insetSequence += 1)}`,
        ...draft,
        corner: draft.corner ?? (index === 0 ? 'br' : 'bl'),
        scaleRatio: draft.scaleRatio ?? 0.32,
        borderColor: draft.borderColor ?? (index === 0 ? '#ef4444' : '#22c55e'),
        borderWidth: draft.borderWidth ?? 2,
        interpolation: draft.interpolation ?? 'nearest',
      }, result.sourceWidth, result.sourceHeight);
      set({ insets: [...state.insets, box], insetsEnabled: true, notice: null });
      return box;
    },

    updateInset: (id, patch) => {
      const state = get();
      const result = state.result;
      if (!result) return;
      set({
        insets: state.insets.map((box) => box.id === id
          ? normalizeInsetBox({ ...box, ...patch, id }, result.sourceWidth, result.sourceHeight)
          : box),
      });
    },

    removeInset: (id) => set((state) => ({
      insets: state.insets.filter((box) => box.id !== id),
      activeTool: state.insets.length <= 1 && state.activeTool === 'inset' ? 'pan' : state.activeTool,
    })),
    clearInsets: () => set({ insets: [], activeTool: 'pan' }),

    requestRoi: (x0, y0, x1, y1) => {
      if (get().activeTool === 'inset') return;
      const result = get().result;
      if (!result || !Number.isFinite(x0) || !Number.isFinite(y0)
        || !Number.isFinite(x1) || !Number.isFinite(y1)) return;
      const clamp = (value: number, limit: number) => Math.max(0, Math.min(limit - 1, Math.floor(value)));
      const [sourceX0, sourceY0] = mapDisplayToSource(
        clamp(x0, result.raster.width), clamp(y0, result.raster.height),
        result.raster.width, result.raster.height, result.sourceWidth, result.sourceHeight,
      );
      const [sourceX1, sourceY1] = mapDisplayToSource(
        clamp(x1, result.raster.width), clamp(y1, result.raster.height),
        result.raster.width, result.raster.height, result.sourceWidth, result.sourceHeight,
      );
      set({
        spectrumOpen: true,
        roiRequest: {
          x0: sourceX0, y0: sourceY0, x1: sourceX1, y1: sourceY1,
          token: (roiToken += 1),
        },
      });
    },

    // --------------------------------------------------------
    // 双图对比
    // --------------------------------------------------------

    toggleCompare: () => {
      const state = get();
      if (state.compare.enabled) {
        set({ compare: { ...state.compare, enabled: false } });
        return;
      }
      let compare: CompareState = { ...state.compare, enabled: true };
      if (!compare.secondaryResult) {
        const file = selectCurrentFile(state);
        const candidates = file?.variables.filter(isImageLike).map((item) => item.name) ?? [];
        const index = candidates.indexOf(state.currentVariableName ?? '');
        const next = candidates[index + 1]
          ?? candidates.find((name) => name !== state.currentVariableName);
        if (file && next) {
          compare = { ...compare, secondaryFileId: file.id, secondaryVariableName: next };
          void get().selectSecondarySource(file.id, next);
        }
      }
      set({ compare: recomputeCompare({ ...state, compare }) });
    },

    setCompareMode: (mode) => {
      const state = get();
      set({ compare: recomputeCompare({ ...state, compare: { ...state.compare, mode } }) });
    },

    selectSecondarySource: async (fileId, variableName) => {
      const state = get();
      const file = state.files.find((item) => item.id === fileId);
      const variable = file?.variables.find((item) => item.name === variableName);
      if (!file || !variable) {
        set({ error: `对比源不存在：${variableName}` });
        return;
      }
      set({ loading: true, loadingName: variableName, error: null });
      try {
        await ensureVariableLoaded(variable);
        const settings = clampSettings(get().settings, variable);
        const secondaryResult = compareProcessor.render(variable, settings);
        const next = get();
        set({
          loading: false,
          loadingName: null,
          compare: recomputeCompare({
            ...next,
            compare: {
              ...next.compare,
              secondaryFileId: fileId,
              secondaryVariableName: variableName,
              secondaryResult,
            },
          }),
        });
      } catch (error) {
        set({ loading: false, loadingName: null, error: `加载对比源失败：${errorMessage(error)}` });
      }
    },

    swapCompareSources: async () => {
      const state = get();
      const { currentFileId, currentVariableName, result } = state;
      const { secondaryFileId, secondaryVariableName, secondaryResult } = state.compare;
      if (!secondaryResult || !secondaryFileId || !secondaryVariableName) return;
      set({
        compare: {
          ...state.compare,
          secondaryFileId: currentFileId,
          secondaryVariableName: currentVariableName,
          secondaryResult: result,
        },
      });
      if (currentFileId !== secondaryFileId) await get().selectFile(secondaryFileId);
      if (currentVariableName !== secondaryVariableName) {
        await get().selectVariable(secondaryVariableName);
      }
      const next = get();
      set({ compare: recomputeCompare(next) });
    },

    updateCompareOptions: (patch) => {
      const state = get();
      const compare = { ...state.compare, ...patch };
      // splitRatio / diffGain / mode 只影响绘制，metricsKey 不变 → 不重算指标。
      set({ compare: recomputeCompare({ ...state, compare }) });
    },

    clearError: () => set({ error: null }),

    clearCache: () => {
      requestSequence += 1;
      for (const file of get().files) release(file.id);
      recency.clear();
      processor = new ImageProcessor();
      compareProcessor = new ImageProcessor();
      set({
        compare: DEFAULT_COMPARE,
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
        roiRequest: null,
        roiRects: [],
        activeTool: 'pan',
        insets: [],
        insetsEnabled: true,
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
