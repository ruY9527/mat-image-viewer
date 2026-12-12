/**
 * 双图对比科研指标（纯 TypeScript，无 DOM / React 依赖）。
 * 与 core/compare_metrics.py 数值语义一致。
 */

export interface CompareMetrics {
  rmse: number;
  mae: number;
  psnr: number;
  ssim: number;
  samDeg: number | null;
  ergas: number | null;
  dataRange: number;
  validPixels: number;
  totalPixels: number;
  shapeMatch: boolean;
}

export interface Plane {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

export interface Cube extends Plane {
  channels: number;
}

const SSIM_WIN_SIZE = 11;
const SSIM_SIGMA = 1.5;
const SSIM_K1 = 0.01;
const SSIM_K2 = 0.03;
const SAM_EPS = 1e-12;

function valueAt(input: ArrayLike<number>, index: number): number {
  const raw: number | bigint = input[index];
  return typeof raw === 'bigint' ? Number(raw) : raw;
}

/** 与 Python infer_data_range 对齐：[0,1]→1，整型≤255→255，其余→max-min。 */
export function inferDataRange(ref: ArrayLike<number>, isInteger = false): number {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < ref.length; index += 1) {
    const value = valueAt(ref, index);
    if (!Number.isFinite(value)) continue;
    lo = Math.min(lo, value);
    hi = Math.max(hi, value);
  }
  if (!Number.isFinite(lo)) return 1;
  if (lo >= 0 && hi <= 1) return 1;
  if (isInteger && hi <= 255) return 255;
  const span = hi - lo;
  return Number.isFinite(span) && span > 0 ? span : 1;
}

function planeAt(plane: Plane, x: number, y: number): number {
  return valueAt(plane.data, y * plane.width + x);
}

/** 与 Python _gaussian_kernel 完全一致：win 点、σ 高斯、归一化。 */
function gaussianKernel(win: number, sigma: number): Float64Array {
  const kernel = new Float64Array(win);
  const half = Math.floor(win / 2);
  let sum = 0;
  for (let index = 0; index < win; index += 1) {
    const offset = index - half;
    const weight = Math.exp(-(offset * offset) / (2 * sigma * sigma));
    kernel[index] = weight;
    sum += weight;
  }
  for (let index = 0; index < win; index += 1) kernel[index] /= sum;
  return kernel;
}

/** reflect101 边缘填充，与 NumPy np.pad(mode='reflect') 一致。 */
function reflectIndex(position: number, size: number): number {
  let value = position;
  while (value < 0 || value >= size) {
    if (value < 0) value = -value;
    if (value >= size) value = 2 * size - 2 - value;
  }
  return value;
}

/** 可分离 1D 卷积，与 Python _gaussian_filter 语义一致。 */
function gaussianFilter(plane: Plane, kernel: Float64Array): Float64Array {
  const { width, height } = plane;
  const output = new Float64Array(width * height);
  const horizontal = new Float64Array(width * height);
  const pad = Math.floor(kernel.length / 2);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let tap = 0; tap < kernel.length; tap += 1) {
        const sx = reflectIndex(x + tap - pad, width);
        sum += kernel[tap] * planeAt(plane, sx, y);
      }
      horizontal[y * width + x] = sum;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let tap = 0; tap < kernel.length; tap += 1) {
        const sy = reflectIndex(y + tap - pad, height);
        sum += kernel[tap] * horizontal[sy * width + x];
      }
      output[y * width + x] = sum;
    }
  }
  return output;
}

/** 标准滑窗高斯 SSIM；小图自动收缩窗口。 */
export function computeSSIM(
  a: Plane,
  b: Plane,
  dataRange?: number,
  winSize = SSIM_WIN_SIZE,
  sigma = SSIM_SIGMA,
): number {
  if (a.width !== b.width || a.height !== b.height || a.width * a.height === 0) return Number.NaN;
  const size = a.width * a.height;
  const valid: number[] = [];
  for (let index = 0; index < size; index += 1) {
    if (Number.isFinite(valueAt(a.data, index)) && Number.isFinite(valueAt(b.data, index))) {
      valid.push(index);
    }
  }
  if (valid.length === 0) return Number.NaN;

  const dynamic = Math.abs(
    dataRange !== undefined && Number.isFinite(dataRange)
      ? dataRange
      : inferDataRange(a.data),
  );
  const c1 = (SSIM_K1 * dynamic) ** 2;
  const c2 = (SSIM_K2 * dynamic) ** 2;
  const cleanA = new Float64Array(size);
  const cleanB = new Float64Array(size);
  for (const index of valid) {
    cleanA[index] = valueAt(a.data, index);
    cleanB[index] = valueAt(b.data, index);
  }
  const planeA: Plane = { data: cleanA, width: a.width, height: a.height };
  const planeB: Plane = { data: cleanB, width: b.width, height: b.height };

  const smallest = Math.min(a.width, a.height);
  if (smallest < 3) {
    let meanA = 0;
    let meanB = 0;
    for (const index of valid) {
      meanA += cleanA[index];
      meanB += cleanB[index];
    }
    meanA /= valid.length;
    meanB /= valid.length;
    let varA = 0;
    let varB = 0;
    let covariance = 0;
    for (const index of valid) {
      varA += (cleanA[index] - meanA) ** 2;
      varB += (cleanB[index] - meanB) ** 2;
      covariance += (cleanA[index] - meanA) * (cleanB[index] - meanB);
    }
    varA /= valid.length;
    varB /= valid.length;
    covariance /= valid.length;
    const numerator = (2 * meanA * meanB + c1) * (2 * covariance + c2);
    const denominator = (meanA * meanA + meanB * meanB + c1) * (varA + varB + c2);
    if (denominator <= 0) return cleanA[valid[0]] === cleanB[valid[0]] ? 1 : 0;
    return numerator / denominator;
  }

  let win = Math.min(winSize, smallest);
  if (win % 2 === 0) win -= 1;
  const kernel = gaussianKernel(win, sigma);
  const muA = gaussianFilter(planeA, kernel);
  const muB = gaussianFilter(planeB, kernel);
  const aa = new Float64Array(size);
  const bb = new Float64Array(size);
  const ab = new Float64Array(size);
  for (let index = 0; index < size; index += 1) {
    aa[index] = cleanA[index] * cleanA[index];
    bb[index] = cleanB[index] * cleanB[index];
    ab[index] = cleanA[index] * cleanB[index];
  }
  const vaPlane: Plane = { data: aa, width: a.width, height: a.height };
  const vbPlane: Plane = { data: bb, width: a.width, height: a.height };
  const covPlane: Plane = { data: ab, width: a.width, height: a.height };
  const varA = gaussianFilter(vaPlane, kernel);
  const varB = gaussianFilter(vbPlane, kernel);
  const covariance = gaussianFilter(covPlane, kernel);

  let score = 0;
  for (const index of valid) {
    const sa2 = varA[index] - muA[index] * muA[index];
    const sb2 = varB[index] - muB[index] * muB[index];
    const sab = covariance[index] - muA[index] * muB[index];
    const numerator = (2 * muA[index] * muB[index] + c1) * (2 * sab + c2);
    const denominator = (muA[index] ** 2 + muB[index] ** 2 + c1) * (sa2 + sb2 + c2);
    if (denominator <= 0) {
      score += Math.abs(cleanA[index] - cleanB[index]) < 1e-15 ? 1 : 0;
    } else {
      score += numerator / denominator;
    }
  }
  return score / valid.length;
}

export interface SliceMetrics {
  rmse: number;
  mae: number;
  psnr: number;
  ssim: number;
  dataRange: number;
  validPixels: number;
  totalPixels: number;
}

/** 当前视图的 RMSE / MAE / PSNR / SSIM。 */
export function computeCompareMetrics(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  shape: { width: number; height: number; channels?: number },
  dataRange?: number,
): SliceMetrics {
  const total = a.length;
  const valid: number[] = [];
  for (let index = 0; index < total; index += 1) {
    if (Number.isFinite(valueAt(a, index)) && Number.isFinite(valueAt(b, index))) {
      valid.push(index);
    }
  }
  const dynamic = dataRange !== undefined
    ? dataRange
    : inferDataRange(a);
  const result: SliceMetrics = {
    rmse: Number.NaN,
    mae: Number.NaN,
    psnr: valid.length === 0 ? Number.POSITIVE_INFINITY : Number.NaN,
    ssim: Number.NaN,
    dataRange: dynamic,
    validPixels: valid.length,
    totalPixels: total,
  };
  if (valid.length === 0) return result;

  let squared = 0;
  let absolute = 0;
  for (const index of valid) {
    const diff = valueAt(a, index) - valueAt(b, index);
    squared += diff * diff;
    absolute += Math.abs(diff);
  }
  const mse = squared / valid.length;
  result.rmse = Math.sqrt(mse);
  result.mae = absolute / valid.length;
  if (dynamic <= 0) result.psnr = Number.NaN;
  else if (mse <= 0) result.psnr = Number.POSITIVE_INFINITY;
  else result.psnr = 10 * Math.log10((dynamic * dynamic) / mse);

  const channels = shape.channels ?? 1;
  const planeSize = shape.width * shape.height;
  if (shape.channels === undefined || channels === 1) {
    result.ssim = computeSSIM(
      { data: a, width: shape.width, height: shape.height },
      { data: b, width: shape.width, height: shape.height },
      dynamic,
    );
  } else {
    const scores: number[] = [];
    for (let channel = 0; channel < channels; channel += 1) {
      const offset = channel * planeSize;
      scores.push(computeSSIM(
        {
          data: Array.prototype.slice.call(a, offset, offset + planeSize),
          width: shape.width,
          height: shape.height,
        },
        {
          data: Array.prototype.slice.call(b, offset, offset + planeSize),
          width: shape.width,
          height: shape.height,
        },
        dynamic,
      ));
    }
    const finite = scores.filter(Number.isFinite);
    result.ssim = finite.length > 0
      ? finite.reduce((sum, value) => sum + value, 0) / finite.length
      : Number.NaN;
  }
  return result;
}

/** 全立方体指标，含 SAM / ERGAS；尺寸不一致返回 shapeMatch=false。 */
export function computeCubeMetrics(
  a: Cube,
  b: Cube,
  dataRange?: number,
  ergasRatio = 4,
): CompareMetrics {
  const dynamic = dataRange !== undefined ? dataRange : inferDataRange(a.data);
  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) {
    return {
      rmse: Number.NaN, mae: Number.NaN, psnr: Number.NaN, ssim: Number.NaN,
      samDeg: null, ergas: null, dataRange: dynamic,
      validPixels: 0, totalPixels: a.width * a.height * a.channels, shapeMatch: false,
    };
  }
  const base = computeCompareMetrics(a.data, b.data, a, dynamic);
  const multi = a.channels >= 2;
  return {
    ...base,
    samDeg: multi ? computeSam(a, b) : null,
    ergas: multi ? computeErgas(a, b, ergasRatio) : null,
    shapeMatch: true,
  };
}

function computeSam(a: Cube, b: Cube): number {
  const planeSize = a.width * a.height;
  let sum = 0;
  let count = 0;
  for (let pixel = 0; pixel < planeSize; pixel += 1) {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    let finite = true;
    for (let channel = 0; channel < a.channels; channel += 1) {
      const av = valueAt(a.data, channel * planeSize + pixel);
      const bv = valueAt(b.data, channel * planeSize + pixel);
      if (!Number.isFinite(av) || !Number.isFinite(bv)) { finite = false; break; }
      dot += av * bv;
      normA += av * av;
      normB += bv * bv;
    }
    if (!finite) continue;
    normA = Math.sqrt(normA);
    normB = Math.sqrt(normB);
    if (normA <= SAM_EPS || normB <= SAM_EPS) continue;
    const cosine = Math.max(-1, Math.min(1, dot / (normA * normB)));
    sum += Math.acos(cosine) * 180 / Math.PI;
    count += 1;
  }
  return count > 0 ? sum / count : Number.NaN;
}

function computeErgas(a: Cube, b: Cube, ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return Number.NaN;
  const planeSize = a.width * a.height;
  let sum = 0;
  let count = 0;
  for (let channel = 0; channel < a.channels; channel += 1) {
    const offset = channel * planeSize;
    let refSum = 0;
    let squared = 0;
    let valid = 0;
    for (let index = 0; index < planeSize; index += 1) {
      const av = valueAt(a.data, offset + index);
      const bv = valueAt(b.data, offset + index);
      if (!Number.isFinite(av) || !Number.isFinite(bv)) continue;
      refSum += av;
      const diff = av - bv;
      squared += diff * diff;
      valid += 1;
    }
    if (valid === 0) continue;
    const mean = refSum / valid;
    if (!Number.isFinite(mean) || Math.abs(mean) < SAM_EPS) continue;
    const rmse = Math.sqrt(squared / valid);
    sum += (rmse / mean) ** 2;
    count += 1;
  }
  return count > 0 ? 100 / ratio * Math.sqrt(sum / count) : Number.NaN;
}

/** 绝对残差 × 倍率；与 Python compute_diff_map 一致。 */
export function computeDiffRaster(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  gain = 1,
): Float64Array {
  const scale = Number.isFinite(gain) ? gain : 1;
  const output = new Float64Array(a.length);
  for (let index = 0; index < output.length; index += 1) {
    const av = valueAt(a, index);
    const bv = valueAt(b, index);
    const diff = Math.abs(av - bv) * scale;
    output[index] = Number.isFinite(av) && Number.isFinite(bv) && Number.isFinite(diff)
      ? diff
      : 0;
  }
  return output;
}
