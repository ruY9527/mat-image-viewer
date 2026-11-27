import { numericValue, type NumericArray, type Statistics } from '../types/mat';
import type { HwcView } from './dimensionDetector';

export const EMPTY_STATISTICS: Statistics = {
  min: Number.NaN,
  max: Number.NaN,
  mean: Number.NaN,
  std: Number.NaN,
  nanCount: 0,
  infiniteCount: 0,
  finiteCount: 0,
};

/** 单遍 Welford 统计，与桌面版一样使用总体标准差并排除 NaN/Inf。 */
export function computeStatistics(data: NumericArray | ArrayLike<number>): Statistics {
  let count = 0;
  let mean = 0;
  let m2 = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let nanCount = 0;
  let infiniteCount = 0;

  for (let index = 0; index < data.length; index += 1) {
    const raw = data[index];
    const value = typeof raw === 'bigint' ? Number(raw) : raw;
    if (Number.isNaN(value)) {
      nanCount += 1;
      continue;
    }
    if (!Number.isFinite(value)) {
      infiniteCount += 1;
      continue;
    }
    count += 1;
    min = Math.min(min, value);
    max = Math.max(max, value);
    const delta = value - mean;
    mean += delta / count;
    m2 += delta * (value - mean);
  }

  if (count === 0) return { ...EMPTY_STATISTICS, nanCount, infiniteCount };
  return {
    min,
    max,
    mean,
    std: Math.sqrt(Math.max(0, m2) / count),
    nanCount,
    infiniteCount,
    finiteCount: count,
  };
}

export function computeViewStatistics(view: HwcView): Statistics {
  let count = 0;
  let mean = 0;
  let m2 = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let nanCount = 0;
  let infiniteCount = 0;
  for (let channel = 0; channel < view.channels; channel += 1) {
    for (let y = 0; y < view.height; y += 1) {
      for (let x = 0; x < view.width; x += 1) {
        const value = view.sample(y, x, channel);
        if (Number.isNaN(value)) { nanCount += 1; continue; }
        if (!Number.isFinite(value)) { infiniteCount += 1; continue; }
        count += 1;
        min = Math.min(min, value);
        max = Math.max(max, value);
        const delta = value - mean;
        mean += delta / count;
        m2 += delta * (value - mean);
      }
    }
  }
  if (count === 0) return { ...EMPTY_STATISTICS, nanCount, infiniteCount };
  return { min, max, mean, std: Math.sqrt(Math.max(0, m2) / count), nanCount, infiniteCount, finiteCount: count };
}

export function computeBandStatistics(view: HwcView, band: number): Statistics {
  return computeStatistics(view.band(band));
}

export function valuesOf(data: NumericArray): number[] {
  return Array.from({ length: data.length }, (_, index) => numericValue(data, index));
}
