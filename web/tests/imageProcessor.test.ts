import { describe, expect, it } from 'vitest';
import { ImageProcessor, renderToRgba } from '../src/core/imageProcessor';
import { mapDisplayToSource, resizeRaster } from '../src/core/resizer';
import { DEFAULT_SETTINGS, type ViewerSettings } from '../src/types/settings';
import type { MatVariable } from '../src/types/mat';

function settings(patch: Partial<ViewerSettings> = {}): ViewerSettings {
  return { ...DEFAULT_SETTINGS, ...patch };
}

function variable(data: Float64Array, shape: number[]): MatVariable {
  return { name: 'fixture', data, shape, dtype: 'float64' };
}

describe('统一渲染管线', () => {
  it('单波段 clamp、统计与缓存正确', () => {
    const processor = new ImageProcessor();
    const source = variable(new Float64Array([0, 1, 2, 3]), [2, 2]);
    const first = processor.render(source, settings({ band_index: 15 }));
    expect(first.band).toBe(0);
    expect(Array.from(first.raster.data)).toEqual([0, 1 / 3, 2 / 3, 1]);
    expect(first.stats).toMatchObject({ min: 0, max: 3, finiteCount: 4 });
    expect(processor.render(source, settings({ band_index: 15, colormap: 'plasma' }))).toBe(first);
    expect(processor.render(source, settings({ band_index: 15 }))).toBe(first);
    expect(processor.render(variable(new Float64Array([0, 1, 2, 3]), source.shape), settings())).not.toBe(first);
  });

  it('RGB 三通道仅按设置独立归一化一次', () => {
    const source = variable(new Float64Array([
      0, 100, -5,
      1, 200, 5,
      0, 100, -5,
      1, 200, 5,
    ]), [2, 2, 3]);
    const result = new ImageProcessor().render(source, settings({
      dimension_mode: 'HWC', display_mode: 'RGB', red_band: 0, green_band: 1, blue_band: 2,
    }));
    expect(result.raster.channels).toBe(3);
    expect(Array.from(result.raster.data)).toEqual([
      0, 0, 0, 1, 1, 1,
      0, 0, 0, 1, 1, 1,
    ]);
    expect(result.bandsUsed).toEqual([0, 1, 2]);
  });

  it('NONE 不拉伸，RGBA 与灰度 LUT 尺寸正确', () => {
    const source = variable(new Float64Array([10, 20, 30, 40]), [2, 2]);
    const result = new ImageProcessor().render(source, settings({ normalize: false, normalize_mode: 'NONE' }));
    expect(Array.from(result.raster.data)).toEqual([10, 20, 30, 40]);
    expect(renderToRgba(result, 'viridis').length).toBe(16);
  });

  it('Resize 后 Pixel Inspector 反算原图并 clamp', () => {
    expect(mapDisplayToSource(511, 511, 512, 512, 64, 48)).toEqual([63, 47]);
    expect(mapDisplayToSource(512, 512, 512, 512, 64, 48)).toEqual([63, 47]);
    expect(mapDisplayToSource(128, 96, 512, 512, 64, 48)).toEqual([16, 9]);
  });

  it('nearest 缩小与坐标反算使用同一半像素模型', () => {
    const source = { data: new Float64Array([10, 20, 30, 40]), width: 4, height: 1, channels: 1 as const };
    const resized = resizeRaster(source, 2, 1, 'nearest');
    expect(Array.from(resized.data)).toEqual([20, 40]);
    expect(mapDisplayToSource(0, 0, 2, 1, 4, 1)).toEqual([1, 0]);
    expect(mapDisplayToSource(1, 0, 2, 1, 4, 1)).toEqual([3, 0]);

    const five = { data: new Float64Array([10, 20, 30, 40, 50]), width: 5, height: 1, channels: 1 as const };
    expect(Array.from(resizeRaster(five, 3, 1, 'nearest').data)).toEqual([10, 30, 50]);
    expect([0, 1, 2].map((x) => mapDisplayToSource(x, 0, 3, 1, 5, 1)[0])).toEqual([0, 2, 4]);
  });

  it('nearest 与 OpenCV 半像素规则一致', () => {
    const output = resizeRaster({
      data: new Float64Array([1, 2, 3, 4]), width: 2, height: 2, channels: 1,
    }, 4, 4, 'nearest');
    expect(Array.from(output.data)).toEqual([
      1, 1, 2, 2,
      1, 1, 2, 2,
      3, 3, 4, 4,
      3, 3, 4, 4,
    ]);
  });

  it('bilinear 边界复制与中心插值有效', () => {
    const output = resizeRaster({
      data: new Float64Array([0, 10, 20, 30]), width: 2, height: 2, channels: 1,
    }, 2, 2, 'bilinear');
    expect(Array.from(output.data)).toEqual([0, 10, 20, 30]);
  });
});
