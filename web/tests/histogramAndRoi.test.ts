import { describe, expect, it } from 'vitest';
import { applyGamma, computeHistogram, manualNormalize } from '../src/core/normalizer';
import { HwcView } from '../src/core/dimensionDetector';
import { getRgbPresets } from '../src/core/rgbComposer';
import {
  detectWavelengthCandidates,
  extractRoiSpectrum,
  formatSpectraCsv,
  formatSpectraSvg,
  normalizeRect,
} from '../src/core/spectrumAnalyzer';
import type { MatVariable } from '../src/types/mat';
import type { CachedMatFile } from '../src/workers/parserClient';

const WIDTH = 8;
const HEIGHT = 8;
const CHANNELS = 2;

function makeData(): Float64Array {
  const data = new Float64Array(WIDTH * HEIGHT * CHANNELS);
  for (let channel = 0; channel < CHANNELS; channel += 1) {
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        // HwcView(HWC) 采用 channel-last 交错布局
        data[(y * WIDTH + x) * CHANNELS + channel] =
          ((x * 7 + y * 13 + channel * 5) % 23) / 23;
      }
    }
  }
  return data;
}

function makeView(): HwcView {
  const variable: MatVariable = {
    name: 'cube',
    data: makeData(),
    shape: [HEIGHT, WIDTH, CHANNELS],
    dtype: 'float64',
  };
  return HwcView.fromVariable(variable, 'HWC');
}

describe('P2 直方图与增强', () => {
  it('manualNormalize / applyGamma 与 Python 基准一致', () => {
    const band0 = Float64Array.from(
      { length: WIDTH * HEIGHT },
      (_, index) => (((index % WIDTH) * 7 + Math.floor(index / WIDTH) * 13) % 23) / 23,
    );
    const manual = manualNormalize(band0, 0.2, 0.8);
    expect(manual[0]).toBeCloseTo(0, 12);
    expect(manual[3]).toBeCloseTo(1, 12);

    const gamma = applyGamma([0, 0.25, 1, Number.NaN, Number.POSITIVE_INFINITY], 2);
    expect(gamma[0]).toBe(0);
    expect(gamma[1]).toBeCloseTo(0.0625, 12);
    expect(gamma[2]).toBe(1);
    expect(Number.isNaN(gamma[3])).toBe(true);
    expect(gamma[4]).toBe(Number.POSITIVE_INFINITY);
  });

  it('computeHistogram 跳过 NaN/Inf 并给出稳定分箱', () => {
    const band0 = Float64Array.from(
      { length: WIDTH * HEIGHT },
      (_, index) => (((index % WIDTH) * 7 + Math.floor(index / WIDTH) * 13) % 23) / 23,
    );
    band0[0] = Number.NaN;
    band0[1] = Number.POSITIVE_INFINITY;
    const hist = computeHistogram(band0, 256);
    expect(hist.counts.reduce((sum, value) => sum + value, 0)).toBe(62);
    expect(hist.counts[0]).toBe(2);

    const constant = computeHistogram([5, 5, 5], 8);
    expect(constant.counts.reduce((sum, value) => sum + value, 0)).toBe(3);
    expect(constant.hi).toBeGreaterThan(constant.lo);
  });

  it('getRgbPresets 按通道数过滤', () => {
    expect(Object.keys(getRgbPresets(2))).toEqual(['AUTO']);
    expect(getRgbPresets(31)['HSI_31_TRUE']).toEqual([25, 14, 6]);
    expect(getRgbPresets(224)['AVIRIS_TRUE']).toEqual([29, 19, 9]);
  });
});

describe('P2 ROI 光谱', () => {
  it('extractRoiSpectrum 与 Python nanmean/nanstd 对齐', () => {
    const roi = extractRoiSpectrum(makeView(), 5, 4, 1, 1);
    expect(roi.mean[0]).toBeCloseTo(0.47608695652173905, 9);
    expect(roi.mean[1]).toBeCloseTo(0.44347826086956516, 9);
    expect(roi.std[0]).toBeCloseTo(0.2970605169846188, 9);
    expect(roi.std[1]).toBeCloseTo(0.30372607298387794, 9);
    expect([roi.width, roi.height]).toEqual([5, 4]);
  });

  it('反向与越界矩形安全归一化', () => {
    expect(normalizeRect(99, 99, -5, -5, WIDTH, HEIGHT)).toEqual([0, 0, 7, 7]);
    const roi = extractRoiSpectrum(makeView(), -10, -10, 100, 100);
    expect([roi.width, roi.height]).toEqual([8, 8]);
  });

  it('detectWavelengthCandidates 匹配名称与长度', () => {
    const file: CachedMatFile = {
      id: 'f', name: 'f.mat', path: 'f.mat', size: 1, format: 'v5',
      variables: [
        { name: 'wavelength', data: Float64Array.from({ length: CHANNELS }, (_, i) => 400 + 10 * i), shape: [CHANNELS], dtype: 'float64' },
        { name: 'wl', data: Float64Array.from({ length: CHANNELS }, (_, i) => i + 1), shape: [CHANNELS], dtype: 'float64' },
        { name: 'bands', data: Float64Array.from({ length: 3 }, (_, i) => i), shape: [3], dtype: 'float64' },
      ],
    };
    expect(detectWavelengthCandidates(file, CHANNELS).map((item) => item.name))
      .toEqual(['wavelength', 'wl']);
  });

  it('CSV/SVG 导出包含波长列与 ±1 std 阴影', () => {
    const csv = formatSpectraCsv(
      [
        { label: 'P1(0,0)', mean: [1, 2] },
        { label: 'ROI1', mean: [3, 4], std: [0.5, 0.25] },
      ],
      [400, 410],
    );
    const [header, first, second] = csv.trim().split('\n');
    expect(header).toBe('band_index,wavelength,P1(0,0),ROI1,ROI1_std');
    expect(first).toBe('0,400,1,3,0.5');
    expect(second).toBe('1,410,2,4,0.25');

    const svg = formatSpectraSvg([
      { label: 'ROI1', mean: [1, 2], std: [0.2, 0.2] },
    ]);
    expect(svg).toContain('<polygon');
    expect(svg).toContain('ROI1');
  });

  it('SVG 导出跳过 NaN/Inf 并转义标签', () => {
    const svg = formatSpectraSvg([
      { label: 'P&1', mean: [Number.NaN, 1, Number.POSITIVE_INFINITY, 2], std: [0, 0.1, 0, 0.1] },
    ]);
    expect(svg).toContain('P&amp;1');
    expect(svg).not.toContain('NaN');
    expect(svg).not.toContain('Infinity');
    expect(svg.match(/<polyline/g)).toHaveLength(1);
  });
});
