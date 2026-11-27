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
): Float64Array {
  const values = input instanceof Float64Array ? input : Float64Array.from(
    Array.from({ length: input.length }, (_, index) => numericValue(input as NumericArray, index)),
  );
  if (mode === 'NONE') return values;
  return mode === 'PERCENTILE'
    ? percentileNormalize(values, percentileLow, percentileHigh)
    : minMaxNormalize(values);
}

/** RGB 三个通道分别统计、分别归一化；入口只执行一次。 */
export function normalizeRgb(
  channels: readonly [Float64Array, Float64Array, Float64Array],
  mode: NormalizeMode,
  percentileLow = 2,
  percentileHigh = 98,
): [Float64Array, Float64Array, Float64Array] {
  return [
    normalizeBand(channels[0], mode, percentileLow, percentileHigh),
    normalizeBand(channels[1], mode, percentileLow, percentileHigh),
    normalizeBand(channels[2], mode, percentileLow, percentileHigh),
  ];
}
