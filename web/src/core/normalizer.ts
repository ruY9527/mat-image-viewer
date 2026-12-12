import { numericValue, type NumericArray } from '../types/mat';
import type { NormalizeMode } from '../types/settings';

function finiteValues(input: NumericArray | ArrayLike<number>): number[] {
  const values: number[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    const value = typeof raw === 'bigint' ? Number(raw) : raw;
    if (Number.isFinite(value)) values.push(value);
  }
  return values;
}

function constantResult(input: NumericArray | ArrayLike<number>, outMin: number): Float64Array {
  const result = new Float64Array(input.length);
  result.fill(outMin);
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    const value = typeof raw === 'bigint' ? Number(raw) : raw;
    if (!Number.isFinite(value)) result[index] = value;
  }
  return result;
}

function minMaxNormalize(
  input: NumericArray | ArrayLike<number>,
  outMin = 0,
  outMax = 1,
): Float64Array {
  const finite = finiteValues(input);
  if (finite.length === 0) return new Float64Array(input.length);
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const value of finite) {
    lo = Math.min(lo, value);
    hi = Math.max(hi, value);
  }
  if (hi - lo < 1e-12) return constantResult(input, outMin);
  const output = new Float64Array(input.length);
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    const value = typeof raw === 'bigint' ? Number(raw) : raw;
    output[index] = ((value - lo) / (hi - lo)) * (outMax - outMin) + outMin;
  }
  return output;
}

/** NumPy percentile 的线性插值规则：(n - 1) * p / 100。 */
export function percentile(sorted: readonly number[], percent: number): number {
  if (sorted.length === 0) return Number.NaN;
  const position = (sorted.length - 1) * percent / 100;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const fraction = position - lower;
  return sorted[lower] + (sorted[upper] - sorted[lower]) * fraction;
}

function manualNormalizeInternal(
  input: NumericArray | ArrayLike<number>,
  lo: number | null,
  hi: number | null,
  outMin: number,
  outMax: number,
): Float64Array {
  const output = new Float64Array(input.length);
  const valid = lo !== null && hi !== null && Number.isFinite(lo)
    && Number.isFinite(hi) && hi > lo;
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    const value = typeof raw === 'bigint' ? Number(raw) : raw;
    if (!valid) {
      output[index] = Number.isFinite(value) ? outMin : value;
    } else {
      const clipped = Math.max(lo!, Math.min(hi!, value));
      output[index] = ((clipped - lo!) / (hi! - lo!)) * (outMax - outMin) + outMin;
    }
  }
  return output;
}

/** 手动 [lo, hi] 线性拉伸；区间非法时退化为常量输出。 */
export function manualNormalize(
  input: NumericArray | ArrayLike<number>,
  lo: number | null,
  hi: number | null,
  outMin = 0,
  outMax = 1,
): Float64Array {
  return manualNormalizeInternal(input, lo, hi, outMin, outMax);
}

function percentileNormalize(
  input: NumericArray | ArrayLike<number>,
  low: number,
  high: number,
  outMin = 0,
  outMax = 1,
): Float64Array {
  const finite = finiteValues(input).sort((a, b) => a - b);
  if (finite.length === 0) return new Float64Array(input.length);
  const lo = percentile(finite, low);
  const hi = percentile(finite, high);
  if (hi - lo < 1e-12) return constantResult(input, outMin);
  const output = new Float64Array(input.length);
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    const value = typeof raw === 'bigint' ? Number(raw) : raw;
    const clipped = Math.max(lo, Math.min(hi, value));
    output[index] = ((clipped - lo) / (hi - lo)) * (outMax - outMin) + outMin;
  }
  return output;
}

export function normalizeBand(
  input: NumericArray | ArrayLike<number>,
  mode: NormalizeMode = 'MIN_MAX',
  percentileLow = 2,
  percentileHigh = 98,
  manualMin: number | null = null,
  manualMax: number | null = null,
): Float64Array {
  const values = input instanceof Float64Array ? input : Float64Array.from(
    Array.from({ length: input.length }, (_, index) => numericValue(input as NumericArray, index)),
  );
  if (mode === 'NONE') return values;
  if (mode === 'PERCENTILE') return percentileNormalize(values, percentileLow, percentileHigh);
  if (mode === 'MANUAL') return manualNormalize(values, manualMin, manualMax);
  return minMaxNormalize(values);
}

/** 归一化后的 gamma 校正：clip(x,0,1)^gamma；NaN 保持 NaN。 */
export function applyGamma(
  input: NumericArray | ArrayLike<number>,
  gamma: number,
): Float64Array {
  const values = input instanceof Float64Array ? input : Float64Array.from(
    Array.from({ length: input.length }, (_, index) => numericValue(input as NumericArray, index)),
  );
  if (!Number.isFinite(gamma) || Math.abs(gamma - 1) < 1e-12) {
    return values instanceof Float64Array ? values : Float64Array.from(values);
  }
  const output = new Float64Array(values.length);
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    output[index] = Number.isFinite(value)
      ? Math.max(0, Math.min(1, value)) ** gamma
      : value;
  }
  return output;
}

export interface HistogramData {
  counts: Uint32Array;
  binEdges: Float64Array;
  lo: number;
  hi: number;
}

/** 有限值 256-bin 直方图；与 Python compute_histogram 语义一致。 */
export function computeHistogram(
  input: NumericArray | ArrayLike<number>,
  bins = 256,
): HistogramData {
  const count = Math.max(2, Math.trunc(bins));
  const finite: number[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    const value = typeof raw === 'bigint' ? Number(raw) : raw;
    if (Number.isFinite(value)) finite.push(value);
  }
  let lo = 0;
  let hi = 1;
  if (finite.length > 0) {
    lo = Number.POSITIVE_INFINITY;
    hi = Number.NEGATIVE_INFINITY;
    for (const value of finite) { lo = Math.min(lo, value); hi = Math.max(hi, value); }
    if (hi - lo < 1e-12) { lo -= 0.5; hi += 0.5; }
  }
  const counts = new Uint32Array(count);
  if (finite.length > 0) {
    const scale = count / (hi - lo);
    for (const value of finite) {
      const index = Math.max(0, Math.min(count - 1, Math.floor((value - lo) * scale)));
      counts[index] += 1;
    }
  }
  const binEdges = Float64Array.from({ length: count + 1 }, (_, index) => lo + (hi - lo) * index / count);
  return { counts, binEdges, lo, hi };
}

/** RGB 三个通道分别统计、分别归一化；入口只执行一次。 */
export function normalizeRgb(
  channels: readonly [Float64Array, Float64Array, Float64Array],
  mode: NormalizeMode,
  percentileLow = 2,
  percentileHigh = 98,
  manualMin: number | null = null,
  manualMax: number | null = null,
): [Float64Array, Float64Array, Float64Array] {
  return [
    normalizeBand(channels[0], mode, percentileLow, percentileHigh, manualMin, manualMax),
    normalizeBand(channels[1], mode, percentileLow, percentileHigh, manualMin, manualMax),
    normalizeBand(channels[2], mode, percentileLow, percentileHigh, manualMin, manualMax),
  ];
}
