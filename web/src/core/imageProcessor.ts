import type { MatVariable, Statistics } from '../types/mat';
import type { ViewerSettings } from '../types/settings';
import { getColormapLut } from './colormaps';
import { HwcView, type Layout } from './dimensionDetector';
import { applyGamma, normalizeBand, normalizeRgb } from './normalizer';
import { resizeRaster, type RasterPlane } from './resizer';
import { composeRgb } from './rgbComposer';
import { computeBandStatistics, computeStatistics } from './statistics';

export interface RenderResult {
  raster: RasterPlane;
  layout: Layout;
  view: HwcView;
  band: number;
  frame: number;
  frames: number;
  bandsUsed: number[];
  stats: Statistics;
  bandStats: Statistics;
  sourceWidth: number;
  sourceHeight: number;
}

export function applyComplexMode(
  view: HwcView,
  mode: ViewerSettings['complex_mode'],
): HwcView {
  if (!view.imag || mode === 'REAL') {
    return mode === 'REAL'
      ? new HwcView(view.data, view.shape, view.mode, undefined, view.frameIndex)
      : view;
  }
  const output = new Float64Array(view.data.length);
  for (let index = 0; index < output.length; index += 1) {
    const raw: number | bigint = view.data[index];
    const real = typeof raw === 'bigint' ? Number(raw) : raw;
    const imaginary = view.imag[index];
    output[index] = mode === 'IMAG'
      ? imaginary
      : mode === 'PHASE'
        ? Math.atan2(imaginary, real)
        : mode === 'LOG_MAGNITUDE'
          ? Math.log1p(Math.hypot(real, imaginary))
          : Math.hypot(real, imaginary);
  }
  return new HwcView(output, view.shape, view.mode, undefined, view.frameIndex);
}

/** 显示转换与桌面版 to_uint8 一致：截断、有符号映射、NaN/Inf 隔离。 */
export function toUint8(input: ArrayLike<number>): Uint8Array {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < input.length; index += 1) {
    const value = input[index];
    if (Number.isFinite(value)) {
      lo = Math.min(lo, value);
      hi = Math.max(hi, value);
    }
  }
  const scale01 = lo >= -1e-9 && hi <= 1 + 1e-9;
  const signed = !scale01 && lo >= -1 && hi <= 1;
  const output = new Uint8Array(input.length);
  for (let index = 0; index < input.length; index += 1) {
    const original = input[index];
    let value = scale01 ? original * 255 : signed ? (original + 1) * 127.5 : original;
    if (Number.isNaN(value)) value = 0;
    else if (value === Number.POSITIVE_INFINITY) value = 255;
    else if (value === Number.NEGATIVE_INFINITY) value = 0;
    output[index] = Math.max(0, Math.min(255, Math.trunc(value)));
  }
  return output;
}

export function renderToRgba(result: RenderResult, colormap: string): Uint8ClampedArray {
  const { raster } = result;
  const bytes = toUint8(raster.data);
  const rgba = new Uint8ClampedArray(raster.width * raster.height * 4);
  if (raster.channels === 3) {
    for (let pixel = 0; pixel < raster.width * raster.height; pixel += 1) {
      rgba[pixel * 4] = bytes[pixel * 3];
      rgba[pixel * 4 + 1] = bytes[pixel * 3 + 1];
      rgba[pixel * 4 + 2] = bytes[pixel * 3 + 2];
      rgba[pixel * 4 + 3] = 255;
    }
  } else {
    const lut = getColormapLut(colormap);
    for (let pixel = 0; pixel < bytes.length; pixel += 1) {
      const lutIndex = bytes[pixel] * 3;
      rgba[pixel * 4] = lut[lutIndex];
      rgba[pixel * 4 + 1] = lut[lutIndex + 1];
      rgba[pixel * 4 + 2] = lut[lutIndex + 2];
      rgba[pixel * 4 + 3] = 255;
    }
  }
  return rgba;
}

/** 变量视图/统计缓存 + 完整渲染缓存；colormap 不参与浮点渲染缓存键。 */
export class ImageProcessor {
  private source?: MatVariable;
  private viewKey = '';
  private cachedView?: HwcView;
  private cachedStats?: Statistics;
  private renderKey = '';
  private cachedResult?: RenderResult;

  render(variable: MatVariable, settings: ViewerSettings): RenderResult {
    const viewKey = `${settings.dimension_mode}:${settings.complex_mode}`;
    if (this.source !== variable || this.viewKey !== viewKey || !this.cachedView || !this.cachedStats) {
      const rawView = HwcView.fromVariable(variable, settings.dimension_mode);
      this.cachedView = applyComplexMode(rawView, settings.complex_mode);
      this.cachedStats = computeStatistics(this.cachedView.data);
      this.source = variable;
      this.viewKey = viewKey;
      this.renderKey = '';
      this.cachedResult = undefined;
    }
    const baseView = this.cachedView;
    const stats = this.cachedStats;
    const renderKey = [
      viewKey, settings.frame_index, settings.display_mode, settings.band_index, settings.red_band,
      settings.green_band, settings.blue_band, settings.normalize,
      settings.normalize_mode, settings.percentileLow, settings.percentileHigh,
      settings.manualMin, settings.manualMax, settings.gamma,
      settings.auto_resize, settings.output_width, settings.output_height,
      settings.interpolation,
    ].join(':');
    if (renderKey === this.renderKey && this.cachedResult) return this.cachedResult;

    const view = new HwcView(
      baseView.data, baseView.shape, baseView.mode, undefined, settings.frame_index,
    );
    let raster: RasterPlane;
    let band = -1;
    let bandsUsed: number[];
    if (settings.display_mode === 'RGB' && view.channels >= 3) {
      const composed = composeRgb(view, settings.red_band, settings.green_band, settings.blue_band);
      bandsUsed = composed.bandsUsed;
      const channels = settings.normalize && settings.normalize_mode !== 'NONE'
        ? normalizeRgb(composed.channels, settings.normalize_mode, settings.percentileLow, settings.percentileHigh, settings.manualMin, settings.manualMax)
        : composed.channels;
      const data = new Float64Array(view.width * view.height * 3);
      for (let pixel = 0; pixel < view.width * view.height; pixel += 1) {
        data[pixel * 3] = channels[0][pixel];
        data[pixel * 3 + 1] = channels[1][pixel];
        data[pixel * 3 + 2] = channels[2][pixel];
      }
      raster = { data, width: view.width, height: view.height, channels: 3 };
    } else {
      band = Math.max(0, Math.min(view.channels - 1, Math.trunc(settings.band_index)));
      bandsUsed = [band];
      const source = view.band(band);
      const data = settings.normalize && settings.normalize_mode !== 'NONE'
        ? normalizeBand(source, settings.normalize_mode, settings.percentileLow, settings.percentileHigh, settings.manualMin, settings.manualMax)
        : source;
      raster = { data, width: view.width, height: view.height, channels: 1 };
    }

    // Gamma 在归一化之后、Resize/Colormap 之前执行（与桌面版一致）。
    raster = { ...raster, data: applyGamma(raster.data, settings.gamma) };

    if (settings.auto_resize) {
      raster = resizeRaster(raster, settings.output_width, settings.output_height, settings.interpolation);
    }
    const result: RenderResult = {
      raster,
      layout: view.layout,
      view,
      band,
      frame: view.frameIndex,
      frames: view.frames,
      bandsUsed,
      stats,
      bandStats: computeBandStatistics(view, bandsUsed[0]),
      sourceWidth: view.width,
      sourceHeight: view.height,
    };
    this.renderKey = renderKey;
    this.cachedResult = result;
    return result;
  }
}

export function processImage(variable: MatVariable, settings: ViewerSettings): RenderResult {
  return new ImageProcessor().render(variable, settings);
}
