/**
 * 剖面线采样与 CSV 格式化（纯 TypeScript，与 core/line_profile.py 一致）。
 */

export interface LineProfileResult {
  distances: number[];
  x: number[];
  y: number[];
  values: number[][];
  labels: string[];
  length: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function sampleBilinear(plane: ArrayLike<number>, width: number, height: number, x: number, y: number): number {
  const cx = clamp(x, 0, Math.max(0, width - 1));
  const cy = clamp(y, 0, Math.max(0, height - 1));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, width - 1);
  const y1 = Math.min(y0 + 1, height - 1);
  const dx = cx - x0;
  const dy = cy - y0;
  const v00 = Number(plane[y0 * width + x0]);
  const v10 = Number(plane[y0 * width + x1]);
  const v01 = Number(plane[y1 * width + x0]);
  const v11 = Number(plane[y1 * width + x1]);
  return (
    v00 * (1 - dx) * (1 - dy)
    + v10 * dx * (1 - dy)
    + v01 * (1 - dx) * dy
    + v11 * dx * dy
  );
}

export function sampleLineProfile(
  planes: ArrayLike<number>[],
  labels: string[],
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  interpolation: 'bilinear' | 'nearest' = 'bilinear',
): LineProfileResult {
  const cx0 = clamp(x0, 0, Math.max(0, width - 1));
  const cy0 = clamp(y0, 0, Math.max(0, height - 1));
  const cx1 = clamp(x1, 0, Math.max(0, width - 1));
  const cy1 = clamp(y1, 0, Math.max(0, height - 1));
  const length = Math.hypot(cx1 - cx0, cy1 - cy0);
  const count = Math.max(2, Math.ceil(length) + 1);
  const distances: number[] = [];
  const x: number[] = [];
  const y: number[] = [];
  const values: number[][] = planes.map(() => []);
  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    const sx = cx0 + (cx1 - cx0) * t;
    const sy = cy0 + (cy1 - cy0) * t;
    distances.push(length * t);
    x.push(sx);
    y.push(sy);
    for (let p = 0; p < planes.length; p += 1) {
      const plane = planes[p];
      if (interpolation === 'nearest') {
        const xi = clamp(Math.round(sx), 0, Math.max(0, width - 1));
        const yi = clamp(Math.round(sy), 0, Math.max(0, height - 1));
        values[p].push(Number(plane[yi * width + xi]));
      } else {
        values[p].push(sampleBilinear(plane, width, height, sx, sy));
      }
    }
  }
  return { distances, x, y, values, labels, length };
}

export function formatProfileCsv(profile: LineProfileResult): string {
  const lines = [['distance_px', 'x', 'y', ...profile.labels].join(',')];
  for (let i = 0; i < profile.distances.length; i += 1) {
    lines.push([
      profile.distances[i].toPrecision(6),
      profile.x[i].toPrecision(6),
      profile.y[i].toPrecision(6),
      ...profile.values.map((series) => Number.isFinite(series[i]) ? series[i].toPrecision(6) : ''),
    ].join(','));
  }
  return lines.join('\n');
}
