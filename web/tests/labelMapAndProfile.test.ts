import { describe, expect, it } from 'vitest';
import { COLORMAP_NAMES, getColormapLut } from '../src/core/colormaps';
import { computeClassificationMetrics, isLikelyLabelMap, renderLabelMapRgba } from '../src/core/labelMap';
import { formatProfileCsv, sampleLineProfile } from '../src/core/lineProfile';

describe('v1.3.0 P2: Label Map, Line Profile & Diverging Colormaps', () => {
  it('识别并渲染离散分类标签图', () => {
    const gt = new Uint8Array([0, 1, 2, 3]);
    expect(isLikelyLabelMap(gt)).toBe(true);
    expect(isLikelyLabelMap(new Float32Array([0.1, 0.5, 0.9]))).toBe(false);
    const rgba = renderLabelMapRgba(gt, 2, 2, true);
    expect(rgba[0]).toBe(0);
    expect(rgba[1]).toBe(0);
    expect(rgba[2]).toBe(0);
    expect(rgba[3]).toBe(255);
    expect(rgba[4]).not.toBe(rgba[8]);
  });

  it('计算 OA / AA / Kappa 与错误掩膜并安全退化', () => {
    const gt = [0, 1, 1, 2, 2, 0];
    const pred = [0, 1, 2, 2, 2, 0];
    const m = computeClassificationMetrics(gt, pred, true);
    expect(m.oa).toBeCloseTo(0.75, 6);
    expect(m.aa).toBeCloseTo(0.75, 6);
    expect(m.errorCount).toBe(1);
    expect(m.errorMask[2]).toBe(1);

    const perfect = computeClassificationMetrics(gt, gt, true);
    expect(perfect.oa).toBeCloseTo(1, 6);
    expect(perfect.aa).toBeCloseTo(1, 6);
    expect(perfect.kappa).toBeCloseTo(1, 6);

    const empty = computeClassificationMetrics([0, 0, 0], [0, 0, 0], true);
    expect(Number.isNaN(empty.oa)).toBe(true);
  });

  it('剖面线采样与 CSV 导出', () => {
    const plane = Array.from({ length: 16 }, (_, i) => i);
    const profile = sampleLineProfile([plane], ['band_0'], 4, 4, 0, 0, 3, 0, 'bilinear');
    expect(profile.values[0]).toEqual([0, 1, 2, 3]);
    const csv = formatProfileCsv(profile);
    expect(csv).toContain('distance_px,x,y,band_0');
  });

  it('发散色图 coolwarm / RdBu / seismic 可用', () => {
    expect(COLORMAP_NAMES).toContain('coolwarm');
    expect(COLORMAP_NAMES).toContain('RdBu');
    expect(COLORMAP_NAMES).toContain('seismic');
    for (const name of ['coolwarm', 'RdBu', 'seismic'] as const) {
      const lut = getColormapLut(name);
      expect(lut.length).toBe(256 * 3);
    }
  });
});
