import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/types/settings';
import type { MatVariable, NumericArray } from '../src/types/mat';
import type { CachedMatFile, MatInput } from '../src/workers/parserClient';
import { useViewerStore } from '../src/store/viewerStore';
import { exportFilesToZip } from '../src/core/exporters';

const mocks = vi.hoisted(() => ({
  parse: vi.fn(),
  release: vi.fn(),
}));

vi.mock('../src/workers/parserClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/workers/parserClient')>();
  return { ...actual, parserClient: { parse: mocks.parse, release: mocks.release } };
});

function input(name: string): MatInput {
  return { name, data: new ArrayBuffer(8), path: `folder/${name}` };
}

function variable(
  name = 'image',
  data: NumericArray | undefined = new Float64Array([0, 1, 2, 3]),
  shape = [2, 2],
): MatVariable {
  return { name, data, shape, dtype: 'float64' };
}

function file(name: string, variables = [variable()]): CachedMatFile {
  return { id: `id-${name}`, name, path: `folder/${name}`, size: 8, format: 'v5', variables };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('viewerStore', () => {
  beforeEach(() => {
    useViewerStore.getState().clearCache();
    mocks.parse.mockReset();
    mocks.release.mockReset().mockResolvedValue(undefined);
    useViewerStore.setState({
      settings: { ...DEFAULT_SETTINGS },
      cacheLimitBytes: 512 * 1024 * 1024,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('LRU 按 matFileBytes 淘汰，并在 selectFile 命中后提升顺序', async () => {
    const files = ['a', 'b', 'c', 'd'].map((name) => file(name));
    mocks.parse.mockImplementation(async (item: MatInput) => files.find((entry) => entry.name === item.name)!);
    useViewerStore.getState().setCacheLimit(128);
    for (const name of ['a', 'b', 'c']) {
      await useViewerStore.getState().loadFiles([input(name)]);
    }
    expect(useViewerStore.getState().cacheBytes).toBe(96);

    await useViewerStore.getState().selectFile('id-a');
    await useViewerStore.getState().loadFiles([input('d')]);
    useViewerStore.getState().setCacheLimit(96);
    expect(useViewerStore.getState().files.map((entry) => entry.id)).toEqual(['id-a', 'id-c', 'id-d']);
    expect(mocks.release).toHaveBeenCalledWith('id-b');

    await useViewerStore.getState().selectFile('id-a');
    useViewerStore.getState().setCacheLimit(32);
    expect(useViewerStore.getState().files.map((entry) => entry.id)).toEqual(['id-a']);
    expect(useViewerStore.getState().currentFileId).toBe('id-a');
    expect(useViewerStore.getState().cacheBytes).toBe(32);
  });

  it('v7.3 懒加载完成后刷新 cacheBytes', async () => {
    const lazy = variable('HSI');
    lazy.data = undefined;
    lazy.loader = vi.fn().mockResolvedValue({ data: new Float64Array(16), shape: [4, 4] });
    mocks.parse.mockResolvedValue({ ...file('lazy', [lazy]), format: 'v7.3' as const });

    await useViewerStore.getState().loadFiles([input('lazy')]);
    expect(lazy.loader).toHaveBeenCalledTimes(1);
    expect(useViewerStore.getState().cacheBytes).toBe(136);
    expect(useViewerStore.getState().result?.sourceWidth).toBe(4);
  });

  it('过期加载结果不覆盖较新的文件选择', async () => {
    const slow = deferred<CachedMatFile>();
    const fast = file('fast');
    mocks.parse.mockImplementation((item: MatInput) =>
      item.name === 'slow' ? slow.promise : Promise.resolve(fast),
    );

    async function* slowInput() { yield input('slow'); }
    const first = useViewerStore.getState().loadFiles(slowInput());
    await vi.waitFor(() => expect(mocks.parse).toHaveBeenCalledWith(expect.objectContaining({ name: 'slow' })));
    const second = useViewerStore.getState().loadFiles([input('fast')]);
    await second;
    slow.resolve(file('slow'));
    await first;

    const state = useViewerStore.getState();
    expect(state.currentFileId).toBe('id-fast');
    expect(state.files.map((entry) => entry.id)).toEqual(['id-fast']);
    expect(state.loading).toBe(false);
    expect(mocks.release).toHaveBeenCalledWith('id-slow');
  });

  it('失败保留旧图，批量加载保留成功项并汇总错误', async () => {
    const good = file('good');
    const noImage = { ...file('bad-shape'), variables: [variable('vector', new Float64Array(3), [3])] };
    mocks.parse.mockImplementation(async (item: MatInput) => {
      if (item.name === 'broken') throw new Error('损坏的 MAT 文件');
      if (item.name === 'bad-shape') return noImage;
      return good;
    });

    await useViewerStore.getState().loadFiles([input('good')]);
    const oldResult = useViewerStore.getState().result;
    await useViewerStore.getState().loadFiles([input('broken'), input('bad-shape')]);

    const state = useViewerStore.getState();
    expect(state.result).toBe(oldResult);
    expect(state.currentFileId).toBe('id-good');
    expect(state.files.map((entry) => entry.id)).toEqual(['id-good', 'id-bad-shape']);
    expect(state.error).toContain('损坏的 MAT 文件');
    expect(state.error).toContain('没有可显示');
  });

  it('接受 squeeze 后 4D 并 clamp 帧索引，保持 2D/3D 默认帧为 0', async () => {
    expect(DEFAULT_SETTINGS.frame_index).toBe(0);
    const data = Float64Array.from({ length: 24 }, (_, index) => index);
    const source = variable('sequence', data, [2, 2, 2, 3]);
    useViewerStore.setState({ settings: { ...DEFAULT_SETTINGS, dimension_mode: 'HWC' } });
    mocks.parse.mockResolvedValue(file('sequence', [source]));
    await useViewerStore.getState().loadFiles([input('sequence')]);

    expect(useViewerStore.getState().result?.layout).toBe('NHWC');
    expect(useViewerStore.getState().result?.frames).toBe(2);
    expect(useViewerStore.getState().settings.frame_index).toBe(0);
    useViewerStore.getState().updateSettings({ frame_index: 99 });
    expect(useViewerStore.getState().settings.frame_index).toBe(1);
    expect(useViewerStore.getState().result?.view.frameIndex).toBe(1);
    expect(useViewerStore.getState().result?.view.sample(0, 0, 0)).toBe(12);
    useViewerStore.getState().updateSettings({ frame_index: -4 });
    expect(useViewerStore.getState().settings.frame_index).toBe(0);
    useViewerStore.getState().updateSettings({ frame_index: Number.NaN });
    expect(useViewerStore.getState().settings.frame_index).toBe(0);

    useViewerStore.getState().clearCache();
    const squeezed = variable('single', new Float64Array(12), [1, 2, 2, 3]);
    mocks.parse.mockResolvedValue(file('single', [squeezed]));
    await useViewerStore.getState().loadFiles([input('single')]);
    expect(useViewerStore.getState().result?.layout).toBe('HWC');
    expect(useViewerStore.getState().result?.frames).toBe(1);
    useViewerStore.getState().updateSettings({ frame_index: 1 });
    expect(useViewerStore.getState().settings.frame_index).toBe(0);
  });

  it('维度切换会 clamp 单波段与 RGB 上限', async () => {
    const source = variable('cube', new Float64Array(12), [2, 2, 3]);
    useViewerStore.setState({ settings: { ...DEFAULT_SETTINGS, dimension_mode: 'HWC' } });
    mocks.parse.mockResolvedValue(file('cube', [source]));
    await useViewerStore.getState().loadFiles([input('cube')]);
    expect(useViewerStore.getState().result?.band).toBe(2);

    useViewerStore.getState().updateSettings({
      display_mode: 'RGB', red_band: 0, green_band: 1, blue_band: 2,
    });
    expect(useViewerStore.getState().result?.bandsUsed).toEqual([0, 1, 2]);

    useViewerStore.getState().updateSettings({ dimension_mode: 'CHW', band_index: 99, red_band: 99 });
    expect(useViewerStore.getState().result?.layout).toBe('CHW');
    expect(useViewerStore.getState().settings.band_index).toBe(1);
    expect(useViewerStore.getState().settings.red_band).toBe(1);
    // CHW 视角只剩两个波段，ImageProcessor 按既有契约回退为单波段。
    expect(useViewerStore.getState().result?.bandsUsed).toEqual([1]);
  });

  // BUG-04 回归：20/10/5 在窄波段数据上会被 clamp 成同一个波段，RGB 会退化成灰度。
  it('窄波段数据下 RGB 波段自动初始化为互不相同的默认值', async () => {
    const three = variable('rgb3', new Float64Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), [2, 2, 3]);
    useViewerStore.setState({ settings: { ...DEFAULT_SETTINGS, dimension_mode: 'HWC' } });
    mocks.parse.mockResolvedValue(file('rgb3', [three]));
    await useViewerStore.getState().loadFiles([input('rgb3')]);
    useViewerStore.getState().updateSettings({ display_mode: 'RGB' });
    const threeSettings = useViewerStore.getState().settings;
    expect([threeSettings.red_band, threeSettings.green_band, threeSettings.blue_band]).toEqual([0, 1, 2]);
    expect(useViewerStore.getState().result?.bandsUsed).toEqual([0, 1, 2]);

    useViewerStore.getState().clearCache();
    // 16 个波段的 CHW 数据：65% / 40% / 15% 估算且互不相同。
    const many = variable('many', new Float64Array(16 * 2 * 2), [16, 2, 2]);
    mocks.parse.mockResolvedValue(file('many', [many]));
    useViewerStore.setState({ settings: { ...DEFAULT_SETTINGS, dimension_mode: 'CHW' } });
    await useViewerStore.getState().loadFiles([input('many')]);
    useViewerStore.getState().updateSettings({ display_mode: 'RGB' });
    const manySettings = useViewerStore.getState().settings;
    // clamp 后是 15/10/5 三个互不相同的波段，不会触发 BUG-04 的兜底初始化。
    const bands = [manySettings.red_band, manySettings.green_band, manySettings.blue_band];
    expect(bands).toEqual([15, 10, 5]);
    expect(useViewerStore.getState().result?.bandsUsed).toEqual(bands);

    // 显式把三者压成同一个波段时，才走 defaultRgbBands 兜底。
    useViewerStore.getState().updateSettings({ red_band: 3, green_band: 3, blue_band: 3 });
    const recovered = useViewerStore.getState().settings;
    const recoveredBands = [recovered.red_band, recovered.green_band, recovered.blue_band];
    expect(recoveredBands).toEqual([10, 6, 2]);
    expect(new Set(recoveredBands).size).toBe(3);
    expect(useViewerStore.getState().result?.bandsUsed).toEqual(recoveredBands);
  });

  it('Resize 后 Pixel Inspector 反算原图，RGB 按 bandsUsed 取值', async () => {
    const source = variable();
    mocks.parse.mockResolvedValue(file('pixels', [source]));
    await useViewerStore.getState().loadFiles([input('pixels')]);
    useViewerStore.getState().updateSettings({ auto_resize: true, output_width: 4, output_height: 4 });
    useViewerStore.getState().inspectPixel(3, 3);
    expect(useViewerStore.getState().pixel).toMatchObject({
      displayX: 3, displayY: 3, x: 1, y: 1, values: [3], value: 3,
    });
    useViewerStore.getState().inspectPixel(4, 0);
    expect(useViewerStore.getState().pixel).toBeNull();

    useViewerStore.getState().clearCache();
    const rgb = variable('rgb', new Float64Array([
      1, 10, 20,
      2, 30, 40,
      3, 50, 60,
      4, 70, 80,
    ]), [2, 2, 3]);
    useViewerStore.setState({ settings: { ...DEFAULT_SETTINGS, dimension_mode: 'HWC' } });
    mocks.parse.mockResolvedValue(file('rgb', [rgb]));
    await useViewerStore.getState().loadFiles([input('rgb')]);
    useViewerStore.getState().updateSettings({
      display_mode: 'RGB', red_band: 2, green_band: 0, blue_band: 1,
    });
    useViewerStore.getState().inspectPixel(0, 0);
    // BUG-03：RGB 不再把三个通道拼成字符串当复数；value 恒为数值，复数走 complexText。
    const inspection = useViewerStore.getState().pixel;
    expect(inspection).toMatchObject({ values: [20, 1, 10], value: 20 });
    expect(inspection?.complexText).toBeUndefined();
  });

  it('缩小时 Pixel Inspector 返回 nearest 实际采样的原图像元', async () => {
    const source = variable('downsample', new Float64Array([
      10, 20, 30, 40,
      50, 60, 70, 80,
    ]), [2, 4]);
    mocks.parse.mockResolvedValue(file('downsample', [source]));
    await useViewerStore.getState().loadFiles([input('downsample')]);
    useViewerStore.getState().updateSettings({
      auto_resize: true, output_width: 2, output_height: 1, interpolation: 'nearest',
      normalize: false, normalize_mode: 'NONE',
    });
    expect(Array.from(useViewerStore.getState().result!.raster.data)).toEqual([60, 80]);
    useViewerStore.getState().inspectPixel(0, 0);
    expect(useViewerStore.getState().pixel).toMatchObject({ x: 1, y: 1, values: [60] });
    useViewerStore.getState().inspectPixel(1, 0);
    expect(useViewerStore.getState().pixel).toMatchObject({ x: 3, y: 1, values: [80] });
  });

  it('异步文件源逐份读取，不会在进入 LRU 前并行物化', async () => {
    const events: string[] = [];
    mocks.parse.mockImplementation(async (item: MatInput) => {
      events.push(`parse:${item.name}`);
      return file(item.name);
    });
    async function* inputs() {
      for (const name of ['a', 'b', 'c']) {
        events.push(`read:${name}`);
        await Promise.resolve();
        yield input(name);
        events.push(`settled:${name}`);
      }
    }
    await useViewerStore.getState().loadFiles(inputs(), { notice: '将逐份解析' });
    expect(events).toEqual([
      'read:a', 'parse:a', 'settled:a',
      'read:b', 'parse:b', 'settled:b',
      'read:c', 'parse:c', 'settled:c',
    ]);
    expect(useViewerStore.getState().notice).toBe('将逐份解析');
  });

  it('仅含元数据的多个 v7.3 文件也按原始 HDF5 字节淘汰', () => {
    const files = ['a', 'b', 'c'].map((name) => {
      const metadata = variable('image');
      metadata.data = undefined;
      return {
        ...file(name, [metadata]),
        format: 'v7.3' as const,
        size: 64,
      };
    });
    useViewerStore.setState({
      files, currentFileId: 'id-c', currentVariableName: 'image', cacheLimitBytes: 128,
    });
    useViewerStore.getState().reconcileCache();
    expect(useViewerStore.getState().files.map((entry) => entry.id)).toEqual(['id-b', 'id-c']);
    expect(useViewerStore.getState().cacheBytes).toBe(128);
    expect(mocks.release).toHaveBeenCalledWith('id-a');
  });

  it('ZIP 懒加载后经公共 reconcileCache 按真实字节淘汰非当前文件', async () => {
    const current = file('current');
    const lazy = variable('image');
    lazy.data = undefined;
    const load = vi.fn(async () => ({ data: new Float64Array([0, 1, 2, 3]), shape: [2, 2] }));
    lazy.loader = load;
    const remote: CachedMatFile = {
      ...file('remote', [lazy]), format: 'v7.3', size: 64,
    };
    useViewerStore.setState({
      files: [current, remote], currentFileId: current.id, currentVariableName: 'image',
      result: null, cacheLimitBytes: 96,
    });
    useViewerStore.getState().reconcileCache();
    const output = await exportFilesToZip(
      [current, remote], current.id, 'image', DEFAULT_SETTINGS, undefined,
      { renderPng: async () => new Blob(['png'], { type: 'image/png' }), yieldToUi: async () => undefined },
    );
    expect(output.failures).toEqual([]);
    expect(load).toHaveBeenCalledOnce();
    expect(useViewerStore.getState().cacheBytes).toBe(96);
    useViewerStore.getState().reconcileCache();
    expect(useViewerStore.getState().files.map((entry) => entry.id)).toEqual([current.id]);
    expect(useViewerStore.getState().cacheBytes).toBe(32);
    expect(mocks.release).toHaveBeenCalledWith(remote.id);
  });

  it('复变量只有存在虚部时才给出 complexText', async () => {
    const real = new Float64Array([1, 2, 3, 4]);
    const imaginary = new Float64Array([10, 20, 30, 40]);
    const complexVariable: MatVariable = {
      name: 'complex', data: real, imag: imaginary, shape: [2, 2], dtype: 'float64',
    };
    mocks.parse.mockResolvedValue(file('complex', [complexVariable]));
    await useViewerStore.getState().loadFiles([input('complex')]);
    useViewerStore.getState().inspectPixel(1, 0);
    const inspection = useViewerStore.getState().pixel;
    // 复变量的显示值走 complex_mode（默认 MAGNITUDE），虚部以 complexText 单独展示。
    expect(inspection?.values).toHaveLength(1);
    expect(inspection?.values[0]).toBeCloseTo(Math.hypot(2, 20), 10);
    expect(inspection?.value).toBeCloseTo(Math.hypot(2, 20), 10);
    expect(inspection?.complexText).toBe('2.00000 +20.0000i');
  });

  // BUG-06：右键取谱 = 定位像素 + 请求光谱面板追加采样点（面板未开时自动打开）。
  it('requestSpectrum 定位像素并发出一次性取谱请求', async () => {
    mocks.parse.mockResolvedValue(file('spec'));
    await useViewerStore.getState().loadFiles([input('spec')]);
    expect(useViewerStore.getState().spectrumOpen).toBe(false);

    useViewerStore.getState().requestSpectrum(1, 0);
    const state = useViewerStore.getState();
    expect(state.spectrumOpen).toBe(true);
    expect(state.pixel).toMatchObject({ x: 1, y: 0 });
    expect(state.spectrumRequest).toMatchObject({ x: 1, y: 0 });

    const token = state.spectrumRequest!.token;
    useViewerStore.getState().requestSpectrum(0, 1);
    expect(useViewerStore.getState().spectrumRequest!.token).toBeGreaterThan(token);

    // 越界点击不产生取谱请求。
    const before = useViewerStore.getState().spectrumRequest!.token;
    useViewerStore.getState().requestSpectrum(99, 99);
    expect(useViewerStore.getState().pixel).toBeNull();
    expect(useViewerStore.getState().spectrumRequest!.token).toBe(before);

    useViewerStore.getState().setSpectrumOpen(false);
    expect(useViewerStore.getState().spectrumOpen).toBe(false);
  });

  it('localStorage 安全读取、合并并持久化设置', async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => values.set(key, value)),
    };
    values.set('mat-image-viewer:settings:v1', JSON.stringify({ colormap: 'viridis', band_index: 2 }));
    vi.stubGlobal('localStorage', storage);
    vi.resetModules();
    const fresh = await import('../src/store/viewerStore');
    expect(fresh.useViewerStore.getState().settings).toMatchObject({
      colormap: 'viridis', band_index: 2, interpolation: DEFAULT_SETTINGS.interpolation,
    });

    fresh.useViewerStore.getState().updateSettings({ colormap: 'plasma' });
    expect(storage.setItem).toHaveBeenCalledWith(
      'mat-image-viewer:settings:v1',
      expect.stringContaining('"colormap":"plasma"'),
    );

    values.set('mat-image-viewer:settings:v1', '{broken');
    vi.resetModules();
    const fallback = await import('../src/store/viewerStore');
    expect(fallback.useViewerStore.getState().settings).toEqual(DEFAULT_SETTINGS);
  });

  it('clearCache 释放 Worker 文件并清空全部运行时引用', async () => {
    mocks.parse.mockImplementation(async (item: MatInput) => file(item.name));
    await useViewerStore.getState().loadFiles([input('a'), input('b')]);
    useViewerStore.getState().inspectPixel(0, 0);
    useViewerStore.getState().clearCache();

    expect(mocks.release).toHaveBeenCalledWith('id-a');
    expect(mocks.release).toHaveBeenCalledWith('id-b');
    expect(useViewerStore.getState()).toMatchObject({
      files: [], currentFileId: null, currentVariableName: null,
      result: null, cacheBytes: 0, pixel: null, loading: false, error: null,
    });
  });
});
