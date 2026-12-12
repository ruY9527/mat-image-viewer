/** 光谱分析核心（纯 TypeScript，无 DOM 依赖）。 */

import { squeezeShape, type HwcView } from './dimensionDetector';
import { numericValue, type MatVariable } from '../types/mat';
import type { CachedMatFile } from '../workers/parserClient';

const WAVELENGTH_HINTS = ['wavelength', 'wavelengths', 'wl', 'bands', 'lambda'];

export interface RoiSpectrum {
  mean: Float64Array;
  std: Float64Array;
  validCounts: Uint32Array;
  width: number;
  height: number;
}

export function normalizeRect(
  x0: number, y0: number, x1: number, y1: number, width: number, height: number,
): [number, number, number, number] {
  const clamp = (value: number, limit: number) => Math.max(0, Math.min(limit - 1, Math.trunc(value)));
  const left = clamp(Math.min(x0, x1), width);
  const right = clamp(Math.max(x0, x1), width);
  const top = clamp(Math.min(y0, y1), height);
  const bottom = clamp(Math.max(y0, y1), height);
  return [left, top, right, bottom];
}

/** ROI 矩形逐波段均值 / 样本标准差（仅有限像元）。 */
export function extractRoiSpectrum(
  view: HwcView, x0: number, y0: number, x1: number, y1: number,
): RoiSpectrum {
  const [left, top, right, bottom] = normalizeRect(x0, y0, x1, y1, view.width, view.height);
  const mean = new Float64Array(view.channels);
  const std = new Float64Array(view.channels);
  const validCounts = new Uint32Array(view.channels);
  for (let channel = 0; channel < view.channels; channel += 1) {
    let count = 0;
    let sum = 0;
    let sumSquares = 0;
    for (let y = top; y <= bottom; y += 1) {
      for (let x = left; x <= right; x += 1) {
        const value = view.sample(y, x, channel);
        if (!Number.isFinite(value)) continue;
        count += 1;
        sum += value;
        sumSquares += value * value;
      }
    }
    validCounts[channel] = count;
    if (count === 0) {
      mean[channel] = Number.NaN;
      std[channel] = Number.NaN;
      continue;
    }
    const average = sum / count;
    mean[channel] = average;
    if (count <= 1) {
      std[channel] = Number.NaN;
    } else {
      // 与 np.nanstd(ddof=1) 对齐的样本标准差。
      const variance = Math.max(0, (sumSquares - count * average * average) / (count - 1));
      std[channel] = Math.sqrt(variance);
    }
  }
  return { mean, std, validCounts, width: right - left + 1, height: bottom - top + 1 };
}

export interface WavelengthCandidate { name: string; data: Float64Array }

/** 扫描 1D 数值变量，匹配名称与长度均符合的波长向量。 */
export function detectWavelengthCandidates(
  file: CachedMatFile,
  channels: number,
): WavelengthCandidate[] {
  const result: WavelengthCandidate[] = [];
  for (const variable of file.variables) {
    const shape = squeezeShape(variable.shape);
    if (shape.length !== 1 || shape[0] !== channels) continue;
    const name = variable.name.split('/').pop()!.replace(/\[\d+\]$/, '').toLowerCase();
    if (!WAVELENGTH_HINTS.some((hint) => name.includes(hint))) continue;
    if (!variable.data) continue;
    const data = new Float64Array(channels);
    let valid = true;
    for (let index = 0; index < channels; index += 1) {
      const value = numericValue(variable.data as NonNullable<MatVariable['data']>, index);
      if (!Number.isFinite(value)) { valid = false; break; }
      data[index] = value;
    }
    if (!valid) continue;
    const positive = Array.from(data).every((value) => value > 0);
    let monotone = true;
    for (let index = 1; index < data.length; index += 1) {
      if (data[index] < data[index - 1]) { monotone = false; break; }
    }
    if (!positive && !monotone) continue;
    result.push({ name: variable.name, data });
  }
  return result;
}

export interface SpectrumSeries {
  label: string;
  mean: ArrayLike<number>;
  std?: ArrayLike<number> | null;
  kind?: 'point' | 'roi';
}

function csvCell(value: number): string {
  return Number.isFinite(value) ? String(value) : '';
}

function xmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** UTF-8 CSV：band_index [wavelength] + 每条曲线的 mean/std 列。 */
export function formatSpectraCsv(
  series: SpectrumSeries[],
  wavelengths?: ArrayLike<number> | null,
): string {
  const headers = ['band_index'];
  const hasWavelength = Boolean(wavelengths && wavelengths.length);
  if (hasWavelength) headers.push('wavelength');
  for (const item of series) {
    headers.push(item.label);
    if (item.std) headers.push(`${item.label}_std`);
  }
  const rows = [headers.join(',')];
  const lengths = series.map((item) => item.mean.length);
  const total = Math.max(lengths.length ? Math.max(...lengths) : 0, hasWavelength ? wavelengths!.length : 0);
  for (let index = 0; index < total; index += 1) {
    const row: string[] = [String(index)];
    if (hasWavelength) row.push(csvCell(wavelengths![index]));
    for (const item of series) {
      row.push(index < item.mean.length ? csvCell(Number(item.mean[index])) : '');
      if (item.std) {
        row.push(index < item.std.length ? csvCell(Number(item.std[index])) : '');
      }
    }
    rows.push(row.join(','));
  }
  return `${rows.join('\n')}\n`;
}

/** SVG 折线图，支持 ±1 std 阴影带（论文级矢量导出）。 */
export function formatSpectraSvg(
  series: SpectrumSeries[],
  wavelengths?: ArrayLike<number> | null,
): string {
  const width = 900;
  const height = 480;
  const padding = 56;
  const allValues = series.flatMap((item) => {
    const values = Array.from(item.mean).filter(Number.isFinite);
    if (!item.std) return values;
    return values.flatMap((value, index) => {
      const deviation = Number(item.std![index]);
      return Number.isFinite(deviation) ? [value - deviation, value + deviation] : [value];
    });
  });
  const lo = allValues.length ? Math.min(...allValues) : 0;
  const hi = allValues.length ? Math.max(...allValues) : 1;
  const span = hi - lo || 1;
  const length = Math.max(1, ...series.map((item) => item.mean.length));
  const xAt = (index: number) => padding + index / Math.max(1, length - 1) * (width - 2 * padding);
  const yAt = (value: number) => height - padding - (value - lo) / span * (height - 2 * padding);
  const colors = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#46f0f0'];
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    '<rect width="100%" height="100%" fill="white"/>',
    `<line x1="${padding}" y1="${height - padding}" x2="${width - padding}" y2="${height - padding}" stroke="#333"/>`,
    `<line x1="${padding}" y1="${padding}" x2="${padding}" y2="${height - padding}" stroke="#333"/>`,
    `<text x="${padding}" y="${height - 12}" font-size="12">${wavelengths ? 'Wavelength' : 'Band Index'}</text>`,
  ];
  series.forEach((item, seriesIndex) => {
    const color = colors[seriesIndex % colors.length];
    if (item.std) {
      const upper = Array.from(item.mean, (value, index) => {
        const deviation = Number(item.std![index]);
        return Number.isFinite(value) && Number.isFinite(deviation)
          ? `${xAt(index)},${yAt(Number(value) + deviation)}` : '';
      }).filter(Boolean);
      const lower = Array.from(item.mean, (value, index) => {
        const deviation = Number(item.std![index]);
        return Number.isFinite(value) && Number.isFinite(deviation)
          ? `${xAt(index)},${yAt(Number(value) - deviation)}` : '';
      }).reverse().filter(Boolean);
      if (upper.length) {
        parts.push(`<polygon points="${[...upper, ...lower].join(' ')}" fill="${color}" fill-opacity="0.2"/>`);
      }
    }
    const points = Array.from(item.mean, (value, index) => (
      Number.isFinite(value) ? `${xAt(index)},${yAt(Number(value))}` : ''
    )).filter(Boolean).join(' ');
    parts.push(`<polyline points="${points}" fill="none" stroke="${color}" stroke-width="2"/>`);
    parts.push(`<text x="${width - padding - 120}" y="${padding + seriesIndex * 18}" font-size="12" fill="${color}">${xmlText(item.label)}</text>`);
  });
  parts.push('</svg>');
  return parts.join('\n');
}
