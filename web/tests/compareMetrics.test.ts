import { describe, expect, it } from 'vitest';
import {
  computeCompareMetrics,
  computeCubeMetrics,
  computeDiffRaster,
  computeSSIM,
  inferDataRange,
  type Cube,
  type Plane,
} from '../src/core/compareMetrics';

const WIDTH = 8;
const HEIGHT = 8;
const CHANNELS = 2;

function makeCube(): Cube {
  const size = WIDTH * HEIGHT * CHANNELS;
  const data = new Float64Array(size);
  for (let channel = 0; channel < CHANNELS; channel += 1) {
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        data[channel * WIDTH * HEIGHT + y * WIDTH + x] =
          ((x * 7 + y * 13 + channel * 5) % 23) / 23;
      }
    }
  }
  return { data, width: WIDTH, height: HEIGHT, channels: CHANNELS };
}

function shifted(source: Cube, delta: number): Cube {
  const data = Float64Array.from(source.data, (value) => value + delta);
  return { data, width: source.width, height: source.height, channels: source.channels };
}

describe('compareMetrics 与 Python 基准对照', () => {
  it('已知偏移图像的五项指标与 Python 输出一致', () => {
    const a = makeCube();
    const b = shifted(a, 0.05);
    const metrics = computeCubeMetrics(a, b, 1.0, 4.0);

    // 基准来自 core/compare_metrics.py 对同一合成数组的计算
    expect(metrics.rmse).toBeCloseTo(0.05, 9);
    expect(metrics.mae).toBeCloseTo(0.05, 9);
    expect(metrics.psnr).toBeCloseTo(26.02059991327962, 6);
    expect(metrics.ssim).toBeCloseTo(0.9949975154150947, 5);
    expect(metrics.samDeg!).toBeCloseTo(2.5035822060031734, 5);
    expect(metrics.ergas!).toBeCloseTo(2.646860951496489, 5);
    expect(metrics.shapeMatch).toBe(true);
  });

  it('自对比返回理想指标且不触发除零', () => {
    const a = makeCube();
    const metrics = computeCubeMetrics(a, { ...a, data: Float64Array.from(a.data) }, 1.0);
    expect(metrics.rmse).toBeCloseTo(0, 12);
    expect(metrics.psnr).toBe(Number.POSITIVE_INFINITY);
    expect(metrics.ssim).toBeCloseTo(1, 6);
    expect(metrics.samDeg).toBeCloseTo(0, 6);
    expect(metrics.ergas).toBeCloseTo(0, 12);
  });

  it('NaN/Inf 仅剔除无效像元', () => {
    const a = makeCube();
    const b = shifted(a, 0);
    const bData = b.data as Float64Array;
    bData[0] = Number.NaN;
    bData[9] = Number.POSITIVE_INFINITY;
    const dataA = Float64Array.from(a.data);
    const dataB = Float64Array.from(b.data);
    dataA[16] = Number.NEGATIVE_INFINITY;

    const result = computeCompareMetrics(dataA, dataB, a);
    expect(result.validPixels).toBe(a.data.length - 3);
    expect(Number.isFinite(result.rmse)).toBe(true);
    expect(Number.isFinite(result.ssim)).toBe(true);
  });

  it('尺寸不一致返回 shapeMatch=false', () => {
    const a = makeCube();
    const smaller: Cube = {
      data: (a.data as Float64Array).subarray(0, 4 * 4 * CHANNELS),
      width: 4,
      height: 4,
      channels: CHANNELS,
    };
    const metrics = computeCubeMetrics(a, smaller);
    expect(metrics.shapeMatch).toBe(false);
    expect(metrics.validPixels).toBe(0);
    expect(Number.isNaN(metrics.rmse)).toBe(true);
  });

  it('小图 SSIM 自动收缩窗口，常量图安全', () => {
    const tiny: Plane = { data: [1, 2, 3, 4], width: 2, height: 2 };
    expect(computeSSIM(tiny, tiny, 3)).toBeCloseTo(1, 6);
    const small = {
      data: Float64Array.from({ length: 25 }, (_, index) => index),
      width: 5,
      height: 5,
    };
    expect(Number.isFinite(computeSSIM(small, small, 24))).toBe(true);
  });

  it('inferDataRange 与 diff raster 语义一致', () => {
    expect(inferDataRange([0, 0.5, 1])).toBe(1);
    expect(inferDataRange([0, 120, 255], true)).toBe(255);
    expect(inferDataRange([100, 300])).toBe(200);

    const diff = computeDiffRaster([1, Number.NaN, 3], [0.5, 2, 1], 4);
    expect(Array.from(diff)).toEqual([2, 0, 8]);
  });
});
