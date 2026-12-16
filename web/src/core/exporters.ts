import { zipSync } from 'fflate';
import { toUint8 } from './arrayData';
import { getColormapLut, type ColormapName } from './colormaps';
import { renderComparisonRgba, viewRange } from './comparisonRenderer';
import { squeezeShape } from './dimensionDetector';
import { drawGifLabel, encodeGifAsync, type GifFrame } from './gifEncoder';
import { processImage, renderToRgba, type RenderResult } from './imageProcessor';
import { composeInsetsRgba, type InsetBox, type RgbaImage } from './insetComposer';
import { ensureVariableLoaded } from './matReader';
import type { CompareOptions } from '../types/image';
import type { MatFile, MatVariable } from '../types/mat';
import type { ResizeInterpolation, ViewerSettings } from '../types/settings';
import type { CachedMatFile } from '../workers/parserClient';

export type ImageExportFormat = 'png' | 'jpeg' | 'webp';

export interface ImageExportResult {
  filename: string;
  blob: Blob;
}

export interface SpectrumPoint {
  id: string;
  label: string;
  x: number;
  y: number;
  values: number[];
  color: string;
}

export interface ZipExportHooks {
  /** 测试可注入确定性的 PNG 字节；生产环境默认走真实 Canvas。 */
  renderPng?: (
    file: CachedMatFile,
    variable: MatVariable,
    result: RenderResult,
    settings: ViewerSettings,
  ) => Promise<Blob>;
  yieldToUi?: () => Promise<void>;
}

const MIME_TYPES: Record<ImageExportFormat, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

function canvas2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('浏览器不支持 Canvas 2D，无法导出图像');
  return context;
}

export function renderResultToCanvas(result: RenderResult, colormap: string): HTMLCanvasElement {
  if (typeof document === 'undefined') throw new Error('当前环境没有 DOM，无法创建导出画布');
  const { width, height } = result.raster;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas2d(canvas);
  const image = context.createImageData(width, height);
  image.data.set(renderToRgba(result, colormap));
  context.putImageData(image, 0, 0);
  return canvas;
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: ImageExportFormat,
  quality = 0.92,
): Promise<Blob> {
  const mimeType = MIME_TYPES[format];
  if (!mimeType) return Promise.reject(new Error(`不支持的图像格式：${String(format)}`));
  if (typeof canvas.toBlob !== 'function') {
    return Promise.reject(new Error('当前浏览器不支持 Canvas.toBlob，无法导出图像'));
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error(`浏览器未能生成 ${format.toUpperCase()} 图像`));
        return;
      }
      // Safari 等浏览器遇到不支持的编码器时可能静默回退为 PNG。
      if (blob.type.toLowerCase() !== mimeType) {
        reject(new Error(`当前浏览器不支持 ${format.toUpperCase()} 导出（${mimeType}），返回的是 ${blob.type || '未知类型'}`));
        return;
      }
      resolve(blob);
    }, mimeType, quality);
  });
}

/** 清理 Windows / macOS / ZIP 路径中的危险字符，同时保留中文等 Unicode 字符。 */
export function safeFilenamePart(value: string, fallback = 'image'): string {
  let cleaned = value.normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/g, '')
    .slice(0, 120)
    .replace(/[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned)) cleaned = `_${cleaned}`;
  return cleaned || fallback;
}

export function buildImageFilename(
  fileName: string,
  variableName: string,
  result: RenderResult,
  format: ImageExportFormat = 'png',
): string {
  const stem = fileName.trim().replace(/\.mat$/i, '');
  const parts = [safeFilenamePart(stem), safeFilenamePart(variableName, 'variable')];
  if (result.raster.channels === 3 && result.bandsUsed.length >= 3) {
    const [red, green, blue] = result.bandsUsed;
    parts.push(`RGB_r${red}_g${green}_b${blue}`);
  } else if (result.view.channels > 1) {
    parts.push(`band${result.band}`);
  }
  const extension = format === 'jpeg' ? 'jpg' : format;
  return `${parts.join('_')}.${extension}`;
}

export async function exportCurrentImage(
  file: Pick<MatFile, 'name'>,
  variable: Pick<MatVariable, 'name'>,
  result: RenderResult,
  settings: ViewerSettings,
  format: ImageExportFormat = 'png',
  quality = 0.92,
): Promise<ImageExportResult> {
  const canvas = renderResultToCanvas(result, settings.colormap);
  const blob = await canvasToBlob(canvas, format, quality);
  return { filename: buildImageFilename(file.name, variable.name, result, format), blob };
}

export async function copyImageToClipboard(result: RenderResult, colormap: string): Promise<void> {
  if (typeof navigator === 'undefined' || typeof navigator.clipboard?.write !== 'function'
    || typeof ClipboardItem === 'undefined') {
    throw new Error('当前浏览器不支持写入图像剪贴板，请改用 PNG 下载');
  }
  // 剪贴板统一使用 PNG，避免浏览器对 JPEG/WebP ClipboardItem 的差异化限制。
  const blob = await canvasToBlob(renderResultToCanvas(result, colormap), 'png');
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`写入图像剪贴板失败：${message}`);
  }
}

function csvNumber(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (value === Number.POSITIVE_INFINITY) return 'Infinity';
  if (value === Number.NEGATIVE_INFINITY) return '-Infinity';
  return String(value);
}

function csvCell(value: string | number): string {
  const text = typeof value === 'number' ? csvNumber(value) : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 长表格式：每个点的每个波段一行；Band 与界面一致，从 0 开始。 */
export function spectrumCsv(points: SpectrumPoint[]): string {
  const rows = ['Band,point label,x,y,value'];
  for (const point of points) {
    point.values.forEach((value, band) => {
      rows.push([band, point.label, point.x, point.y, value].map(csvCell).join(','));
    });
  }
  return `${rows.join('\r\n')}\r\n`;
}

export function spectrumChartToCanvas(
  points: SpectrumPoint[],
  width = 900,
  height = 420,
): HTMLCanvasElement {
  if (points.length === 0 || points.every((point) => point.values.length === 0)) {
    throw new Error('没有可绘制的光谱数据，请先添加采样点');
  }
  if (typeof document === 'undefined') throw new Error('当前环境没有 DOM，无法创建光谱图画布');
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 240 || height < 180) {
    throw new Error('光谱图尺寸无效，宽至少 240、高至少 180 像素');
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.trunc(width);
  canvas.height = Math.trunc(height);
  const context = canvas2d(canvas);
  const w = canvas.width;
  const h = canvas.height;
  const plot = { left: 62, right: w - 24, top: 58, bottom: h - 48 };
  const bandCount = Math.max(...points.map((point) => point.values.length));
  const finite = points.flatMap((point) => point.values.filter(Number.isFinite));
  let yMin = finite.length > 0 ? Math.min(...finite) : 0;
  let yMax = finite.length > 0 ? Math.max(...finite) : 1;
  if (yMin === yMax) {
    const padding = Math.max(1, Math.abs(yMin) * 0.05);
    yMin -= padding;
    yMax += padding;
  } else {
    const padding = (yMax - yMin) * 0.06;
    yMin -= padding;
    yMax += padding;
  }
  const xFor = (band: number) => plot.left + (bandCount <= 1 ? 0.5 : band / (bandCount - 1)) * (plot.right - plot.left);
  const yFor = (value: number) => plot.bottom - ((value - yMin) / (yMax - yMin)) * (plot.bottom - plot.top);

  context.fillStyle = '#10151d';
  context.fillRect(0, 0, w, h);
  context.font = '12px system-ui, sans-serif';
  context.lineWidth = 1;
  context.textBaseline = 'middle';
  for (let tick = 0; tick <= 5; tick += 1) {
    const ratio = tick / 5;
    const y = plot.bottom - ratio * (plot.bottom - plot.top);
    context.strokeStyle = '#293340';
    context.beginPath();
    context.moveTo(plot.left, y);
    context.lineTo(plot.right, y);
    context.stroke();
    context.fillStyle = '#aebdca';
    context.textAlign = 'right';
    context.fillText((yMin + ratio * (yMax - yMin)).toPrecision(4), plot.left - 9, y);
  }
  const xTicks = Math.min(6, bandCount);
  for (let tick = 0; tick < xTicks; tick += 1) {
    const band = xTicks <= 1 ? 0 : Math.round(tick * (bandCount - 1) / (xTicks - 1));
    const x = xFor(band);
    context.strokeStyle = '#202a36';
    context.beginPath();
    context.moveTo(x, plot.top);
    context.lineTo(x, plot.bottom);
    context.stroke();
    context.fillStyle = '#aebdca';
    context.textAlign = 'center';
    context.fillText(String(band), x, plot.bottom + 20);
  }
  context.strokeStyle = '#657486';
  context.strokeRect(plot.left, plot.top, plot.right - plot.left, plot.bottom - plot.top);
  context.fillStyle = '#aebdca';
  context.textAlign = 'center';
  context.fillText('Band', (plot.left + plot.right) / 2, h - 15);

  // 非有限值断开折线，避免 NaN/Inf 污染坐标范围。
  for (const point of points) {
    context.strokeStyle = point.color;
    context.fillStyle = point.color;
    context.lineWidth = 2;
    context.beginPath();
    let drawing = false;
    point.values.forEach((value, band) => {
      if (!Number.isFinite(value)) {
        drawing = false;
        return;
      }
      const x = xFor(band);
      const y = yFor(value);
      if (!drawing) context.moveTo(x, y);
      else context.lineTo(x, y);
      drawing = true;
    });
    context.stroke();
    point.values.forEach((value, band) => {
      if (!Number.isFinite(value)) return;
      context.beginPath();
      context.arc(xFor(band), yFor(value), 2.5, 0, Math.PI * 2);
      context.fill();
    });
  }

  let legendX = plot.left;
  context.font = '12px system-ui, sans-serif';
  context.textAlign = 'left';
  for (const point of points) {
    const label = `${point.label} (${point.x}, ${point.y})`;
    const labelWidth = Math.min(150, context.measureText(label).width);
    if (legendX + labelWidth + 30 > plot.right) break;
    context.fillStyle = point.color;
    context.fillRect(legendX, 24, 12, 3);
    context.fillText(label, legendX + 18, 26, 130);
    legendX += labelWidth + 34;
  }
  return canvas;
}

export interface SpectrumChartSeries {
  label: string;
  mean: ArrayLike<number>;
  std?: ArrayLike<number> | null;
  color: string;
}

/** ROI/多点光谱图 → 高分辨率 Canvas（PNG 导出用，dpr 默认 2x）。 */
export function spectraChartToCanvas(
  series: SpectrumChartSeries[],
  wavelengths: ArrayLike<number> | null = null,
  width = 900,
  height = 420,
  dpr = 2,
): HTMLCanvasElement {
  if (typeof document === 'undefined') throw new Error('当前环境没有 DOM，无法创建光谱图画布');
  const canvas = document.createElement('canvas');
  const scale = Math.max(1, Math.min(4, dpr));
  canvas.width = Math.trunc(width * scale);
  canvas.height = Math.trunc(height * scale);
  const context = canvas2d(canvas);
  context.scale(scale, scale);
  const plot = { left: 62, right: width - 24, top: 58, bottom: height - 48 };
  const values = series.flatMap((item) => Array.from(item.mean).filter(Number.isFinite));
  const withStd = series.flatMap((item) => item.std
    ? Array.from(item.mean, (value, index) => {
      const deviation = Number(item.std![index]);
      return Number.isFinite(deviation) ? [value - deviation, value + deviation] : [value];
    }).flat()
    : []);
  const all = [...values, ...withStd].filter(Number.isFinite);
  let yMin = all.length ? Math.min(...all) : 0;
  let yMax = all.length ? Math.max(...all) : 1;
  if (yMin === yMax) { yMin -= 1; yMax += 1; }
  const padding = (yMax - yMin) * 0.06;
  yMin -= padding;
  yMax += padding;
  const length = Math.max(1, ...series.map((item) => item.mean.length));
  const axisValue = (index: number) => (
    wavelengths && index < wavelengths.length ? Number(wavelengths[index]) : index
  );
  const xFor = (index: number) => plot.left + (
    length <= 1 ? 0.5 : index / (length - 1)
  ) * (plot.right - plot.left);
  const yFor = (value: number) => plot.bottom - (value - yMin) / (yMax - yMin) * (plot.bottom - plot.top);

  context.fillStyle = '#10151d';
  context.fillRect(0, 0, width, height);
  context.font = '12px system-ui, sans-serif';
  context.textBaseline = 'middle';
  for (let tick = 0; tick <= 5; tick += 1) {
    const ratio = tick / 5;
    const y = plot.bottom - ratio * (plot.bottom - plot.top);
    context.strokeStyle = '#293340';
    context.beginPath();
    context.moveTo(plot.left, y);
    context.lineTo(plot.right, y);
    context.stroke();
    context.fillStyle = '#aebdca';
    context.textAlign = 'right';
    context.fillText((yMin + ratio * (yMax - yMin)).toPrecision(4), plot.left - 9, y);
  }
  const xTicks = Math.min(6, length);
  for (let tick = 0; tick < xTicks; tick += 1) {
    const index = xTicks <= 1 ? 0 : Math.round(tick * (length - 1) / (xTicks - 1));
    const x = xFor(index);
    context.strokeStyle = '#202a36';
    context.beginPath();
    context.moveTo(x, plot.top);
    context.lineTo(x, plot.bottom);
    context.stroke();
    context.fillStyle = '#aebdca';
    context.textAlign = 'center';
    context.fillText(axisValue(index).toPrecision(5), x, plot.bottom + 20);
  }
  context.strokeStyle = '#657486';
  context.strokeRect(plot.left, plot.top, plot.right - plot.left, plot.bottom - plot.top);
  context.fillStyle = '#aebdca';
  context.textAlign = 'center';
  context.fillText(wavelengths ? 'Wavelength' : 'Band Index', (plot.left + plot.right) / 2, height - 15);

  for (const item of series) {
    if (item.std) {
      context.fillStyle = `${item.color}33`;
      context.beginPath();
      let started = false;
      for (let index = 0; index < item.mean.length; index += 1) {
        const value = Number(item.mean[index]);
        const deviation = Number(item.std[index] ?? Number.NaN);
        if (!Number.isFinite(value) || !Number.isFinite(deviation)) continue;
        const x = xFor(index);
        if (!started) { context.moveTo(x, yFor(value - deviation)); started = true; }
        else context.lineTo(x, yFor(value - deviation));
      }
      for (let index = item.mean.length - 1; index >= 0; index -= 1) {
        const value = Number(item.mean[index]);
        const deviation = Number(item.std[index] ?? Number.NaN);
        if (!Number.isFinite(value) || !Number.isFinite(deviation)) continue;
        context.lineTo(xFor(index), yFor(value + deviation));
      }
      context.closePath();
      context.fill();
    }
    context.strokeStyle = item.color;
    context.lineWidth = 1.6;
    context.beginPath();
    let drawing = false;
    for (let index = 0; index < item.mean.length; index += 1) {
      const value = Number(item.mean[index]);
      if (!Number.isFinite(value)) { drawing = false; continue; }
      const x = xFor(index);
      const y = yFor(value);
      if (!drawing) context.moveTo(x, y); else context.lineTo(x, y);
      drawing = true;
    }
    context.stroke();
  }

  context.textAlign = 'left';
  series.forEach((item, index) => {
    const legendX = plot.left + (index % 3) * 210;
    const legendY = 24 + Math.floor(index / 3) * 18;
    context.fillStyle = item.color;
    context.fillRect(legendX, legendY - 4, 12, 3);
    context.fillStyle = '#aebdca';
    context.fillText(item.label, legendX + 18, legendY, 180);
  });
  return canvas;
}

function isDisplayable(variable: MatVariable): boolean {
  const shape = squeezeShape(variable.shape);
  return (shape.length === 2 || shape.length === 3)
    && shape.every((size) => Number.isFinite(size) && size > 0);
}

function selectVariable(
  file: CachedMatFile,
  currentFileId: string | null,
  currentVariableName: string | null,
): MatVariable {
  const current = file.id === currentFileId
    ? file.variables.find((variable) => variable.name === currentVariableName && isDisplayable(variable))
    : undefined;
  const variable = current ?? file.variables.find(isDisplayable);
  if (!variable) throw new Error(`文件 ${file.name} 没有可显示的 2D / 3D 图像变量`);
  return variable;
}

function uniqueZipName(filename: string, used: Set<string>): string {
  const match = filename.match(/^(.*?)(\.[^.]*)?$/);
  const stem = match?.[1] || 'image';
  const extension = match?.[2] || '';
  let candidate = filename;
  let sequence = 2;
  while (used.has(candidate.toLocaleLowerCase())) {
    candidate = `${stem}_${sequence}${extension}`;
    sequence += 1;
  }
  used.add(candidate.toLocaleLowerCase());
  return candidate;
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 0);
  });
}

export async function exportFilesToZip(
  files: CachedMatFile[],
  currentFileId: string | null,
  currentVariableName: string | null,
  settings: ViewerSettings,
  onProgress?: (done: number, total: number, name: string) => void,
  hooks: ZipExportHooks = {},
): Promise<{ blob: Blob; failures: string[] }> {
  if (files.length === 0) throw new Error('没有可导出的 MAT 文件');
  const renderPng = hooks.renderPng ?? (async (
    _file: CachedMatFile,
    _variable: MatVariable,
    result: RenderResult,
  ) => canvasToBlob(renderResultToCanvas(result, settings.colormap), 'png'));
  const pause = hooks.yieldToUi ?? yieldToUi;
  const entries: Record<string, Uint8Array> = {};
  const usedNames = new Set<string>();
  const failures: string[] = [];
  let done = 0;

  for (const file of files) {
    try {
      const variable = selectVariable(file, currentFileId, currentVariableName);
      await ensureVariableLoaded(variable);
      const result = processImage(variable, settings);
      const blob = await renderPng(file, variable, result, settings);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      entries[uniqueZipName(buildImageFilename(file.name, variable.name, result), usedNames)] = bytes;
    } catch (error) {
      failures.push(`${file.name}：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      done += 1;
      onProgress?.(done, files.length, file.name);
      await pause();
    }
  }

  if (Object.keys(entries).length === 0) {
    throw new Error(`全部 ${files.length} 个文件导出失败：${failures.join('；')}`);
  }
  const zipped = zipSync(entries, { level: 6 });
  return { blob: new Blob([zipped], { type: 'application/zip' }), failures };
}
