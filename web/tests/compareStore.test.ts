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

function makeData(offset: number): NumericArray {
  const data = new Float64Array(4 * 4 * 2);
  for (let index = 0; index < data.length; index += 1) {
    data[index] = ((index * 7) % 19) / 19 + offset;
  }
  return data;
}

function makeFile(name: string, offset: number): CachedMatFile {
  return {
    id: `id-${name}`,
    name,
    path: `folder/${name}.mat`,
    size: 16,
    format: 'v5',
    variables: [
      { name: 'GT', data: makeData(offset), shape: [4, 4, 2], dtype: 'float64' },
      { name: 'Pred', data: makeData(offset + 0.1), shape: [4, 4, 2], dtype: 'float64' },
    ],
  };
}

describe('compare store', () => {
  beforeEach(async () => {
    useViewerStore.getState().clearCache();
    useViewerStore.setState({ settings: { ...DEFAULT_SETTINGS } });
    mocks.parse.mockReset();
    mocks.release.mockReset().mockResolvedValue(undefined);
    const files = [makeFile('gt', 0), makeFile('pred', 0.05)];
    mocks.parse.mockImplementation(async (item: MatInput) =>
      files.find((entry) => entry.name === item.name)!,
    );
    await useViewerStore.getState().loadFiles([
      { name: 'gt', data: new ArrayBuffer(8) },
    ]);
  });

  it('开关对比、切换三种模式并交换 A/B', async () => {
    const store = useViewerStore.getState();
    store.toggleCompare();
    expect(useViewerStore.getState().compare.enabled).toBe(true);
    await useViewerStore.getState().selectSecondarySource('id-gt', 'Pred');
    expect(useViewerStore.getState().compare.secondaryVariableName).toBe('Pred');
    expect(useViewerStore.getState().compare.metrics?.shapeMatch).toBe(true);

    for (const mode of ['SWIPE', 'DIFF', 'SIDE_BY_SIDE'] as const) {
      useViewerStore.getState().setCompareMode(mode);
      expect(useViewerStore.getState().compare.mode).toBe(mode);
    }

    await useViewerStore.getState().swapCompareSources();
    expect(useViewerStore.getState().currentVariableName).toBe('Pred');
    expect(useViewerStore.getState().compare.secondaryVariableName).toBe('GT');

    useViewerStore.getState().toggleCompare();
    expect(useViewerStore.getState().compare.enabled).toBe(false);
  });

  it('拖动卷帘与调整倍率不触发指标重算', async () => {
    useViewerStore.getState().toggleCompare();
    await useViewerStore.getState().selectSecondarySource('id-gt', 'Pred');
    const before = useViewerStore.getState().compare.metrics;

    useViewerStore.getState().updateCompareOptions({ splitRatio: 0.32, diffGain: 6 });
    expect(useViewerStore.getState().compare.metrics).toBe(before);
    expect(useViewerStore.getState().compare.splitRatio).toBe(0.32);

    // Data Range 变化属于指标输入，必须重算。
    useViewerStore.getState().updateCompareOptions({ dataRange: 255 });
    expect(useViewerStore.getState().compare.metrics).not.toBe(before);
    expect(useViewerStore.getState().compare.metrics?.dataRange).toBe(255);
  });

  it('A/B 共用 frame_index 并分别 clamp，帧变化进入指标键', async () => {
    useViewerStore.getState().clearCache();
    useViewerStore.setState({ settings: { ...DEFAULT_SETTINGS, dimension_mode: 'HWC' } });
    const a: CachedMatFile = {
      id: 'id-a4', name: 'a4', path: 'folder/a4.mat', size: 8, format: 'v5',
      variables: [{
        name: 'A', shape: [2, 2, 2, 3], dtype: 'float64',
        data: Float64Array.from({ length: 24 }, (_, index) => index),
      }],
    };
    const b: CachedMatFile = {
      id: 'id-b3', name: 'b3', path: 'folder/b3.mat', size: 8, format: 'v5',
      variables: [{
        name: 'B', shape: [1, 2, 2, 3], dtype: 'float64',
        data: Float64Array.from({ length: 12 }, (_, index) => index),
      }],
    };
    mocks.parse.mockImplementation(async (item: MatInput) => item.name === 'a4' ? a : b);
    await useViewerStore.getState().loadFiles([
      { name: 'a4', data: new ArrayBuffer(8) },
      { name: 'b3', data: new ArrayBuffer(8) },
    ]);
    await useViewerStore.getState().selectFile('id-a4');
    useViewerStore.getState().toggleCompare();
    await useViewerStore.getState().selectSecondarySource('id-b3', 'B');
    const before = useViewerStore.getState().compare.metrics;
    const beforeKey = useViewerStore.getState().compare.metricsKey;

    useViewerStore.getState().updateSettings({ frame_index: 1 });
    const state = useViewerStore.getState();
    expect(state.settings.frame_index).toBe(1);
    expect(state.result?.view.frameIndex).toBe(1);
    expect(state.result?.view.sample(0, 0, 0)).toBe(12);
    expect(state.compare.secondaryResult?.view.frames).toBe(1);
    expect(state.compare.secondaryResult?.view.frameIndex).toBe(0);
    expect(state.compare.metricsKey).not.toBe(beforeKey);
    expect(state.compare.metrics).not.toBe(before);
  });
});
