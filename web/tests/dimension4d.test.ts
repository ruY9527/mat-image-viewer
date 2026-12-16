import { afterEach, describe, expect, it, vi } from 'vitest';
import { DimensionError, HwcView, logicalShape } from '../src/core/dimensionDetector';
import { ImageProcessor, renderToRgba } from '../src/core/imageProcessor';
import * as statistics from '../src/core/statistics';
import type { MatVariable } from '../src/types/mat';
import { DEFAULT_SETTINGS, type ViewerSettings } from '../src/types/settings';

function variable(shape: number[], data: Float64Array): MatVariable {
  return { name: 'cube4d', data, shape, dtype: 'float64' };
}

function settings(patch: Partial<ViewerSettings> = {}): ViewerSettings {
  return {
    ...DEFAULT_SETTINGS,
    normalize: false,
    normalize_mode: 'NONE',
    auto_resize: false,
    band_index: 0,
    ...patch,
  };
}

describe('4D dimension detection and zero-copy frames', () => {
  afterEach(() => vi.restoreAllMocks());

  it('maps squeezed 4D shapes to NHWC/NCHW and rejects 5D+', () => {
    expect(logicalShape([2, 5, 4, 3])).toEqual({
      frames: 2, height: 5, width: 4, channels: 3, layout: 'NHWC',
    });
    expect(logicalShape([2, 3, 4, 5])).toEqual({
      frames: 2, height: 4, width: 5, channels: 3, layout: 'NCHW',
    });
    expect(logicalShape([2, 5, 4, 3], 'CHW')).toEqual({
      frames: 2, height: 4, width: 3, channels: 5, layout: 'NCHW',
    });
    expect(logicalShape([2, 3, 4, 5], 'HWC')).toEqual({
      frames: 2, height: 3, width: 4, channels: 5, layout: 'NHWC',
    });
    expect(logicalShape([1, 5, 4, 3])).toEqual({
      frames: 1, height: 5, width: 4, channels: 3, layout: 'HWC',
    });
    expect(() => logicalShape([1, 2, 3, 4, 5, 6])).toThrow(DimensionError);
  });

  it('addresses NHWC frame/spectrum/band values without copying source data', () => {
    const data = Float64Array.from({ length: 24 }, (_, index) => index);
    const view = new HwcView(data, [2, 2, 3, 2], 'HWC', undefined, 1);
    expect(view.data).toBe(data);
    expect([view.frames, view.frameIndex, view.frameStride, view.frameOffset]).toEqual([2, 1, 12, 12]);
    expect(view.layout).toBe('NHWC');
    expect(view.index(1, 2, 1)).toBe(23);
    expect(view.sample(1, 2, 1)).toBe(23);
    expect(view.spectrum(1, 2)).toEqual([22, 23]);
    expect(Array.from(view.band(0))).toEqual([12, 14, 16, 18, 20, 22]);
    expect(new HwcView(data, [2, 2, 3, 2], 'HWC', undefined, 99).frameIndex).toBe(1);
    expect(new HwcView(data, [2, 2, 3, 2], 'HWC', undefined, -2).frameIndex).toBe(0);
    expect(new HwcView(data, [2, 2, 3, 2], 'HWC', undefined, Number.NaN).frameIndex).toBe(0);
  });

  it('addresses NCHW frame/spectrum/band values using channel strides', () => {
    const data = Float64Array.from({ length: 24 }, (_, index) => index);
    const view = new HwcView(data, [2, 2, 3, 2], 'CHW', undefined, 1);
    expect(view.data).toBe(data);
    expect([view.frames, view.frameIndex, view.frameStride, view.frameOffset]).toEqual([2, 1, 12, 12]);
    expect(view.layout).toBe('NCHW');
    expect(view.index(2, 1, 1)).toBe(23);
    expect(view.sample(2, 1, 1)).toBe(23);
    expect(view.spectrum(0, 0)).toEqual([12, 18]);
    expect(Array.from(view.band(1))).toEqual([18, 19, 20, 21, 22, 23]);
  });

  it('keeps global statistics cached across frame changes and rasterizes the selected frame', () => {
    const source = variable(
      [2, 2, 2, 2],
      new Float64Array([
        1, 2, 3, 4, 5, 6, 7, 8,
        10, Number.NaN, 20, 30, 40, 50, 60, Number.POSITIVE_INFINITY,
      ]),
    );
    const spy = vi.spyOn(statistics, 'computeStatistics');
    const processor = new ImageProcessor();
    const first = processor.render(source, settings({ dimension_mode: 'HWC', frame_index: 0 }));
    expect(first.stats).toMatchObject({
      min: 1, max: 60, finiteCount: 14, nanCount: 1, infiniteCount: 1,
    });
    expect(spy).toHaveBeenCalledTimes(1);

    const second = processor.render(source, settings({ dimension_mode: 'HWC', frame_index: 1 }));
    expect(second.frame).toBe(1);
    expect(second.frames).toBe(2);
    expect(second.view.sample(0, 0, 0)).toBe(10);
    expect(Array.from(second.raster.data)).toEqual([10, 20, 40, 60]);
    expect(second.stats).toBe(first.stats);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(processor.render(source, settings({ dimension_mode: 'HWC', frame_index: 1 }))).toBe(second);
    expect(spy).toHaveBeenCalledTimes(1);

    processor.render(source, settings({ dimension_mode: 'CHW', frame_index: 1 }));
    expect(spy).toHaveBeenCalledTimes(2);
    processor.render(source, settings({ dimension_mode: 'CHW', frame_index: 1, complex_mode: 'REAL' }));
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('keeps 4D NaN/Inf and constant frames numerically safe', () => {
    const data = new Float64Array(16).fill(5);
    data[0] = Number.NaN;
    data[2] = Number.POSITIVE_INFINITY;
    const source = variable([2, 2, 2, 2], data);
    const processor = new ImageProcessor();
    const nonFinite = processor.render(source, settings({ dimension_mode: 'HWC', frame_index: 0 }));
    expect(Number.isNaN(nonFinite.raster.data[0])).toBe(true);
    expect(nonFinite.raster.data[1]).toBe(Number.POSITIVE_INFINITY);
    expect(Array.from(renderToRgba(nonFinite, 'GRAY')).every(Number.isFinite)).toBe(true);
    const constant = processor.render(source, settings({ dimension_mode: 'HWC', frame_index: 1 }));
    expect(Array.from(constant.raster.data)).toEqual([5, 5, 5, 5]);

    const normalized = processor.render(source, settings({
      dimension_mode: 'HWC', frame_index: 1, normalize: true, normalize_mode: 'MIN_MAX',
    }));
    expect(Array.from(normalized.raster.data)).toEqual([0, 0, 0, 0]);
    expect(normalized.stats.finiteCount).toBe(14);
  });
});
