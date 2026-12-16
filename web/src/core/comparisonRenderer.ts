import type { CompareOptions, RenderResult } from '../types/image';
import type { RasterPlane } from './arrayData';
import { toUint8 } from './arrayData';
import { getColormapLut, type ColormapName } from './colormaps';
import { composeInsetsRgba, type InsetBox, type RgbaImage } from './insetComposer';

export function viewRange(result: RenderResult): [number, number] {
  const range = result.view.range;
  if (result.layout === 'mono') return range.m0;
  if (result.layout === 'gray3d') {
    const first = result.view.firstBand ?? 0;
    return range.m3?.[first] ?? range.m0;
  }
  return [0, 255];
}

export function sharedRaster(
  result: RenderResult,
  sharedScale: boolean,
  range: [number, number],
): RasterPlane {
  if (!sharedScale || result.layout === 'rgb' || result.layout === 'rgb4d') return result.raster;
  return {
    width: result.raster.width,
    height: result.raster.height,
    channels: result.raster.channels,
    data: toUint8(result.raster.data, range[0], range[1]),
  };
}

export function diffRaster(a: RenderResult, b: RenderResult, gain: number): RasterPlane {
  const aData = toUint8(a.raster.data, 0, 1);
  const bData = toUint8(b.raster.data, 0, 1);
  const data = new Uint8ClampedArray(aData.length);
  for (let index = 0; index < data.length; index += 1) {
    data[index] = Math.min(255, Math.abs(aData[index] - bData[index]) * gain);
  }
  return { width: a.raster.width, height: a.raster.height, channels: 1, data };
}

export function rasterToRgba(
  raster: RasterPlane,
  range: [number, number],
  colormap: ColormapName,
): Uint8ClampedArray {
  const output = new Uint8ClampedArray(raster.width * raster.height * 4);
  if (raster.channels === 1) {
    const gray = toUint8(raster.data, range[0], range[1]);
    const lut = getColormapLut(colormap);
    for (let pixel = 0; pixel < gray.length; pixel += 1) {
      const value = gray[pixel];
      output[pixel * 4] = lut[value * 3];
      output[pixel * 4 + 1] = lut[value * 3 + 1];
      output[pixel * 4 + 2] = lut[value * 3 + 2];
      output[pixel * 4 + 3] = 255;
    }
  } else {
    const rgb = toUint8(raster.data, 0, 1);
    for (let pixel = 0; pixel < raster.width * raster.height; pixel += 1) {
      output[pixel * 4] = rgb[pixel * 3];
      output[pixel * 4 + 1] = rgb[pixel * 3 + 1];
      output[pixel * 4 + 2] = rgb[pixel * 3 + 2];
      output[pixel * 4 + 3] = 255;
    }
  }
  return output;
}

export interface CompareRenderOptions {
  compare: Pick<CompareOptions, 'mode' | 'sharedScale' | 'diffGain' | 'splitRatio'>;
  colormap: ColormapName;
  insets?: InsetBox[];
  insetsEnabled?: boolean;
}

export function renderCompareSource(
  result: RenderResult,
  colormap: ColormapName,
  insets: InsetBox[] = [],
  insetsEnabled = true,
  rangeOverride?: [number, number],
): RgbaImage {
  const rgba = rasterToRgba(result.raster, rangeOverride ?? viewRange(result), colormap);
  return {
    data: insetsEnabled && insets.length > 0
      ? composeInsetsRgba(rgba, result.raster.width, result.raster.height, insets, result.sourceWidth, result.sourceHeight)
      : rgba,
    width: result.raster.width,
    height: result.raster.height,
  };
}

/** Pure RGBA comparison renderer shared by interactive comparison and export. */
export function renderComparisonRgba(
  a: RenderResult,
  b: RenderResult,
  options: CompareRenderOptions,
): RgbaImage {
  const rangeA = viewRange(a);
  const rangeB = viewRange(b);
  const range: [number, number] = [Math.min(rangeA[0], rangeB[0]), Math.max(rangeA[1], rangeB[1])];
  const aImage = renderCompareSource(a, options.colormap, options.insets, options.insetsEnabled, range);
  const bImage = renderCompareSource(b, options.colormap, options.insets, options.insetsEnabled, range);
  if (options.compare.mode === 'diff') {
    const raster = diffRaster(a, b, options.compare.diffGain);
    return {
      data: composeInsetsRgba(
        rasterToRgba(raster, [0, 255], options.colormap),
        raster.width,
        raster.height,
        options.insetsEnabled === false ? [] : (options.insets ?? []),
        a.sourceWidth,
        a.sourceHeight,
      ),
      width: raster.width,
      height: raster.height,
    };
  }
  if (options.compare.mode === 'swipe') {
    const width = Math.min(aImage.width, bImage.width);
    const height = Math.min(aImage.height, bImage.height);
    const output = new Uint8ClampedArray(width * height * 4);
    const split = Math.max(0, Math.min(width, Math.round(width * options.compare.splitRatio)));
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const source = x < split ? aImage : bImage;
        const sourceOffset = (y * source.width + x) * 4;
        const targetOffset = (y * width + x) * 4;
        output[targetOffset] = source.data[sourceOffset];
        output[targetOffset + 1] = source.data[sourceOffset + 1];
        output[targetOffset + 2] = source.data[sourceOffset + 2];
        output[targetOffset + 3] = 255;
      }
    }
    return { data: output, width, height };
  }
  const width = aImage.width + bImage.width;
  const height = Math.max(aImage.height, bImage.height);
  const output = new Uint8ClampedArray(width * height * 4);
  output.fill(255);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    output[pixel * 4] = 0;
    output[pixel * 4 + 1] = 0;
    output[pixel * 4 + 2] = 0;
  }
  for (const [image, offsetX] of [[aImage, 0], [bImage, aImage.width]] as const) {
    for (let y = 0; y < image.height; y += 1) {
      for (let x = 0; x < image.width; x += 1) {
        const sourceOffset = (y * image.width + x) * 4;
        const targetOffset = (y * width + x + offsetX) * 4;
        output[targetOffset] = image.data[sourceOffset];
        output[targetOffset + 1] = image.data[sourceOffset + 1];
        output[targetOffset + 2] = image.data[sourceOffset + 2];
        output[targetOffset + 3] = 255;
      }
    }
  }
  return { data: output, width, height };
}
