import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NumericArray } from '../src/types/mat';
import type { CachedMatFile, MatInput } from '../src/workers/parserClient';
import { DEFAULT_SETTINGS } from '../src/types/settings';
import { useViewerStore } from '../src/store/viewerStore';

const mocks = vi.hoisted(() => ({ parse: vi.fn(), release: vi.fn() }));
vi.mock('../src/workers/parserClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/workers/parserClient')>();
  return { ...actual, parserClient: { parse: mocks.parse, release: mocks.release } };
});

function makeFile(): CachedMatFile {
  const data: NumericArray = new Float64Array(4 * 4 * 2);
  for (let index = 0; index < data.length; index += 1) {
    data[index] = ((index * 7) % 19) / 19;
  }
  return {
    id: 'id-roi',
    name: 'roi',
    path: 'roi.mat',
    size: 16,
    format: 'v5',
    variables: [
      { name: 'A', data, shape: [4, 4, 2], dtype: 'float64' },
      { name: 'B', data: Float64Array.from(data, (value) => value + 0.1), shape: [4, 4, 2], dtype: 'float64' },
    ],
  };
}

describe('ROI / 增强设置 store', () => {
  beforeEach(async () => {
    useViewerStore.getState().clearCache();
    useViewerStore.setState({ settings: { ...DEFAULT_SETTINGS } });
    mocks.parse.mockReset();
    mocks.release.mockReset().mockResolvedValue(undefined);
    mocks.parse.mockResolvedValue(makeFile());
    await useViewerStore.getState().loadFiles([{ name: 'roi', data: new ArrayBuffer(8) } as MatInput]);
  });

  it('Shift 框选换算为原始像元坐标并打开光谱面板', () => {
    useViewerStore.getState().requestRoi(0, 0, 3, 3);
    const state = useViewerStore.getState();
    expect(state.spectrumOpen).toBe(true);
    expect(state.roiRequest).toMatchObject({ x0: 0, y0: 0, x1: 3, y1: 3 });
    expect(state.roiRequest!.token).toBeGreaterThan(0);
  });

  it('切换变量时清空 ROI 叠加与待消费请求', async () => {
    useViewerStore.getState().setRoiRects([{
      id: 'roi-1', x0: 0, y0: 0, x1: 2, y1: 2, color: '#fff',
    }]);
    useViewerStore.getState().requestRoi(0, 0, 2, 2);
    await useViewerStore.getState().selectVariable('B');
    const state = useViewerStore.getState();
    expect(state.roiRects).toEqual([]);
    expect(state.roiRequest).toBeNull();
  });

  it('Gamma / 手动区间设置被安全收敛', () => {
    useViewerStore.getState().updateSettings({ gamma: 9, manualMin: NaN, manualMax: 2 });
    const settings = useViewerStore.getState().settings;
    expect(settings.gamma).toBe(3);
    expect(settings.manualMin).toBeNull();
    expect(settings.manualMax).toBe(2);

    useViewerStore.getState().updateSettings({ gamma: -1, normalize_mode: 'MANUAL' });
    expect(useViewerStore.getState().settings.gamma).toBe(0.2);
  });
});
