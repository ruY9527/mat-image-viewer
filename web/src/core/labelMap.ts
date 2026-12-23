/**
 * 离散分类图 / 语义分割掩膜与精度指标（纯 TypeScript，与 core/label_map.py 一致）。
 */

export const LABEL_PALETTE_RGB: ReadonlyArray<readonly [number, number, number]> = [
  [31, 119, 180], [174, 199, 232], [255, 127, 14], [255, 187, 120],
  [44, 160, 44], [152, 223, 138], [214, 39, 40], [255, 152, 150],
  [148, 103, 189], [197, 176, 213], [140, 86, 75], [196, 156, 148],
  [227, 119, 194], [247, 182, 210], [127, 127, 127], [199, 199, 199],
  [188, 189, 34], [219, 219, 141], [23, 190, 207], [158, 218, 229],
  [57, 59, 121], [82, 84, 163], [107, 110, 207], [156, 158, 222],
  [99, 121, 57], [140, 162, 82], [181, 207, 107], [206, 219, 156],
  [140, 109, 49], [189, 158, 57], [231, 186, 82], [231, 203, 148],
  [132, 60, 57], [173, 73, 74], [214, 97, 107], [231, 150, 156],
  [123, 65, 115], [165, 81, 148], [206, 109, 189], [222, 158, 214],
];

export interface ClassificationMetrics {
  oa: number;
  aa: number;
  kappa: number;
  perClassAccuracy: Record<number, number>;
  validPixels: number;
  errorCount: number;
  errorMask: Uint8Array;
}

export function classColor(classId: number, zeroAsBackground = true): readonly [number, number, number] {
  if (zeroAsBackground && classId === 0) return [0, 0, 0];
  const offset = zeroAsBackground && classId > 0 ? 1 : 0;
  const idx = ((Math.abs(Math.round(classId)) - offset) % LABEL_PALETTE_RGB.length + LABEL_PALETTE_RGB.length) % LABEL_PALETTE_RGB.length;
  return LABEL_PALETTE_RGB[idx];
}

export function isLikelyLabelMap(data: ArrayLike<number>, maxClasses = 64): boolean {
  if (data.length === 0) return false;
  const unique = new Set<number>();
  let min = Number.POSITIVE_INFINITY;
  for (let i = 0; i < data.length; i += 1) {
    const v = Number(data[i]);
    if (!Number.isFinite(v)) continue;
    if (Math.floor(v) !== v) return false;
    unique.add(v);
    if (v < min) min = v;
    if (unique.size > maxClasses) return false;
  }
  return unique.size > 0 && (min === 0 || min === 1);
}

export function renderLabelMapRgba(
  data: ArrayLike<number>,
  width: number,
  height: number,
  zeroAsBackground = true,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const raw = Number(data[i]);
    const p = i * 4;
    if (!Number.isFinite(raw)) {
      out[p + 3] = 255;
      continue;
    }
    const label = Math.round(raw);
    const [r, g, b] = classColor(label, zeroAsBackground);
    out[p] = r;
    out[p + 1] = g;
    out[p + 2] = b;
    out[p + 3] = 255;
  }
  return out;
}

export function computeClassificationMetrics(
  gt: ArrayLike<number>,
  pred: ArrayLike<number>,
  ignoreZero = true,
): ClassificationMetrics {
  const n = Math.min(gt.length, pred.length);
  const errorMask = new Uint8Array(n);
  const gtCounts = new Map<number, number>();
  const predCounts = new Map<number, number>();
  const correctCounts = new Map<number, number>();
  let validPixels = 0;
  let correct = 0;
  let errorCount = 0;

  for (let i = 0; i < n; i += 1) {
    const g = Number(gt[i]);
    const p = Number(pred[i]);
    if (!Number.isFinite(g) || !Number.isFinite(p)) continue;
    const gl = Math.round(g);
    const pl = Math.round(p);
    if (ignoreZero && gl === 0) continue;
    validPixels += 1;
    gtCounts.set(gl, (gtCounts.get(gl) ?? 0) + 1);
    predCounts.set(pl, (predCounts.get(pl) ?? 0) + 1);
    if (gl === pl) {
      correct += 1;
      correctCounts.set(gl, (correctCounts.get(gl) ?? 0) + 1);
    } else {
      errorCount += 1;
      errorMask[i] = 1;
    }
  }

  if (validPixels === 0) {
    return {
      oa: Number.NaN,
      aa: Number.NaN,
      kappa: Number.NaN,
      perClassAccuracy: {},
      validPixels: 0,
      errorCount: 0,
      errorMask,
    };
  }

  const oa = correct / validPixels;
  const perClassAccuracy: Record<number, number> = {};
  let recallSum = 0;
  for (const [cls, count] of gtCounts.entries()) {
    const recall = (correctCounts.get(cls) ?? 0) / count;
    perClassAccuracy[cls] = recall;
    recallSum += recall;
  }
  const aa = gtCounts.size > 0 ? recallSum / gtCounts.size : Number.NaN;
  const allClasses = new Set<number>([...gtCounts.keys(), ...predCounts.keys()]);
  let peSum = 0;
  for (const cls of allClasses) {
    peSum += ((gtCounts.get(cls) ?? 0) * (predCounts.get(cls) ?? 0)) / (validPixels * validPixels);
  }
  const kappa = Math.abs(1 - peSum) < 1e-12
    ? (correct === validPixels ? 1 : Number.NaN)
    : (oa - peSum) / (1 - peSum);

  return { oa, aa, kappa, perClassAccuracy, validPixels, errorCount, errorMask };
}
