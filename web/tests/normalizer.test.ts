import { describe, expect, it } from 'vitest';
import { getColormapLut } from '../src/core/colormaps';
import { normalizeBand, normalizeRgb, percentile } from '../src/core/normalizer';
import { toUint8 } from '../src/core/imageProcessor';

describe('NaN/Inf 安全归一化', () => {
  it('Min-Max 只使用有限值并保留非有限值供显示转换', () => {
    const output = normalizeBand([0, 0.5, 1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]);
    expect(Array.from(output.slice(0, 3))).toEqual([0, 0.5, 1]);
    expect(Number.isNaN(output[3])).toBe(true);
    expect(output[4]).toBe(Number.POSITIVE_INFINITY);
    expect(output[5]).toBe(Number.NEGATIVE_INFINITY);
  });

  it('全无效与常量图安全返回', () => {
    expect(Array.from(normalizeBand([Number.NaN, Number.POSITIVE_INFINITY]))).toEqual([0, 0]);
    const constant = normalizeBand([4, 4, Number.NaN]);
    expect(Array.from(constant.slice(0, 2))).toEqual([0, 0]);
    expect(Number.isNaN(constant[2])).toBe(true);
  });

  it('Percentile 与 NumPy 线性插值一致并截断极值', () => {
    const values = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    expect(percentile(values, 25)).toBe(2.25);
    const output = normalizeBand([...values, Number.NaN], 'PERCENTILE', 20, 80);
    expect(output[0]).toBe(0);
    expect(output[9]).toBe(1);
    expect(output[5]).toBeCloseTo((5 - 1.8) / (7.2 - 1.8), 14);
  });

  it('RGB 每个通道独立归一化且只归一化一次', () => {
    const output = normalizeRgb([
      new Float64Array([0, 1]),
      new Float64Array([100, 200]),
      new Float64Array([-5, 5]),
    ], 'MIN_MAX');
    for (const channel of output) expect(Array.from(channel)).toEqual([0, 1]);
  });
});

describe('显示转换与 LUT', () => {
  it('隔离 NaN/Inf，并兼容 0..1、-1..1 与整数范围', () => {
    expect(Array.from(toUint8([0, 0.5, 1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])))
      .toEqual([0, 127, 255, 0, 255, 0]);
    expect(Array.from(toUint8([-1, 0, 1]))).toEqual([0, 127, 255]);
    expect(Array.from(toUint8([-20, 20, 300]))).toEqual([0, 20, 255]);
  });

  it('256 级 LUT 与 matplotlib 端点一致', () => {
    expect(Array.from(getColormapLut('viridis').slice(0, 3))).toEqual([68, 1, 84]);
    expect(Array.from(getColormapLut('viridis').slice(-3))).toEqual([253, 231, 36]);
    expect(getColormapLut('gray').length).toBe(256 * 3);
    expect(getColormapLut('gray')).toBe(getColormapLut('gray'));
  });
});
