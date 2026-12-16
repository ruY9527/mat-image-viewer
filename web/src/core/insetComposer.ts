export type InsetCorner = 'tl' | 'tr' | 'bl' | 'br';
export type InsetInterpolation = 'nearest' | 'bilinear';

export interface InsetBox {
  id: string;
  /** Inclusive rectangle in original source-pixel coordinates. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  corner: InsetCorner;
  /** Inset width as a fraction of the main image width. */
  scaleRatio: number;
  borderColor: string;
  borderWidth: number;
  interpolation: InsetInterpolation;
  showConnector?: boolean;
}

export interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

const CORNERS: InsetCorner[] = ['tl', 'tr', 'bl', 'br'];

function assertSize(value: number, label: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${label} 必须是正整数。`);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeInsetBox(
  box: InsetBox,
  sourceWidth: number,
  sourceHeight: number,
): InsetBox {
  assertSize(sourceWidth, '源图像宽度');
  assertSize(sourceHeight, '源图像高度');
  let x0 = clamp(Math.round(Math.min(box.x0, box.x1)), 0, sourceWidth - 1);
  let x1 = clamp(Math.round(Math.max(box.x0, box.x1)), 0, sourceWidth - 1);
  let y0 = clamp(Math.round(Math.min(box.y0, box.y1)), 0, sourceHeight - 1);
  let y1 = clamp(Math.round(Math.max(box.y0, box.y1)), 0, sourceHeight - 1);
  const minWidth = Math.min(2, sourceWidth);
  const minHeight = Math.min(2, sourceHeight);
  if (x1 - x0 + 1 < minWidth) {
    x1 = Math.min(sourceWidth - 1, x0 + minWidth - 1);
    x0 = Math.max(0, x1 - minWidth + 1);
  }
  if (y1 - y0 + 1 < minHeight) {
    y1 = Math.min(sourceHeight - 1, y0 + minHeight - 1);
    y0 = Math.max(0, y1 - minHeight + 1);
  }
  return {
    ...box,
    x0,
    y0,
    x1,
    y1,
    corner: CORNERS.includes(box.corner) ? box.corner : 'br',
    scaleRatio: clamp(Number.isFinite(box.scaleRatio) ? box.scaleRatio : 0.32, 0.25, 0.45),
    borderColor: /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(box.borderColor) ? box.borderColor : '#ef4444',
    borderWidth: clamp(Math.round(box.borderWidth || 2), 1, 6),
    interpolation: box.interpolation === 'bilinear' ? 'bilinear' : 'nearest',
  };
}

function parseColor(color: string): [number, number, number, number] {
  const normalized = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color) ? color : '#ef4444';
  return [
    Number.parseInt(normalized.slice(1, 3), 16),
    Number.parseInt(normalized.slice(3, 5), 16),
    Number.parseInt(normalized.slice(5, 7), 16),
    normalized.length === 9 ? Number.parseInt(normalized.slice(7, 9), 16) : 255,
  ];
}

function setPixel(
  output: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  color: readonly [number, number, number, number],
): void {
  const px = Math.round(x);
  const py = Math.round(y);
  if (px < 0 || py < 0 || px >= width || py >= height) return;
  const offset = (py * width + px) * 4;
  const alpha = color[3] / 255;
  output[offset] = Math.round(output[offset] * (1 - alpha) + color[0] * alpha);
  output[offset + 1] = Math.round(output[offset + 1] * (1 - alpha) + color[1] * alpha);
  output[offset + 2] = Math.round(output[offset + 2] * (1 - alpha) + color[2] * alpha);
  output[offset + 3] = 255;
}

function fillRect(
  output: Uint8ClampedArray,
  width: number,
  height: number,
  left: number,
  top: number,
  rectWidth: number,
  rectHeight: number,
  color: readonly [number, number, number, number],
): void {
  for (let y = Math.max(0, top); y < Math.min(height, top + rectHeight); y += 1) {
    for (let x = Math.max(0, left); x < Math.min(width, left + rectWidth); x += 1) {
      setPixel(output, width, height, x, y, color);
    }
  }
}

function strokeRect(
  output: Uint8ClampedArray,
  width: number,
  height: number,
  left: number,
  top: number,
  right: number,
  bottom: number,
  borderWidth: number,
  color: readonly [number, number, number, number],
): void {
  const border = Math.max(1, Math.round(borderWidth));
  fillRect(output, width, height, left, top, right - left + 1, border, color);
  fillRect(output, width, height, left, bottom - border + 1, right - left + 1, border, color);
  fillRect(output, width, height, left, top, border, bottom - top + 1, color);
  fillRect(output, width, height, right - border + 1, top, border, bottom - top + 1, color);
}

function drawDashedLine(
  output: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: readonly [number, number, number, number],
): void {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
  for (let step = 0; step <= steps; step += 1) {
    if (Math.floor(step / 4) % 2 !== 0) continue;
    const t = step / steps;
    setPixel(output, width, height, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, color);
  }
}

function sample(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  interpolation: InsetInterpolation,
  channel: number,
): number {
  if (interpolation === 'nearest') {
    const px = clamp(Math.round(x), 0, width - 1);
    const py = clamp(Math.round(y), 0, height - 1);
    return source[(py * width + px) * 4 + channel];
  }
  const clampedX = clamp(x, 0, width - 1);
  const clampedY = clamp(y, 0, height - 1);
  const x0 = Math.floor(clampedX);
  const y0 = Math.floor(clampedY);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = clampedX - x0;
  const fy = clampedY - y0;
  const p00 = source[(y0 * width + x0) * 4 + channel];
  const p10 = source[(y0 * width + x1) * 4 + channel];
  const p01 = source[(y1 * width + x0) * 4 + channel];
  const p11 = source[(y1 * width + x1) * 4 + channel];
  return (p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy;
}

interface InsetLayout {
  box: InsetBox;
  color: [number, number, number, number];
  sourceLeft: number;
  sourceTop: number;
  sourceRight: number;
  sourceBottom: number;
  insetLeft: number;
  insetTop: number;
  insetWidth: number;
  insetHeight: number;
}

function layoutInset(
  box: InsetBox,
  width: number,
  height: number,
  sourceWidth: number,
  sourceHeight: number,
): InsetLayout {
  const margin = Math.max(1, Math.round(Math.min(width, height) * 0.02));
  const cropWidth = box.x1 - box.x0 + 1;
  const cropHeight = box.y1 - box.y0 + 1;
  const renderedCropWidth = cropWidth * width / sourceWidth;
  const renderedCropHeight = cropHeight * height / sourceHeight;
  const aspect = renderedCropHeight / renderedCropWidth;
  const tinySource = sourceWidth < 32 || sourceHeight < 32;
  const maxWidth = Math.max(1, tinySource ? Math.floor(width / 2) : width - margin * 2);
  const maxHeight = Math.max(1, tinySource ? Math.floor(height / 2) : height - margin * 2);
  let insetWidth = Math.max(1, Math.min(maxWidth, Math.round(width * box.scaleRatio)));
  let insetHeight = Math.max(1, Math.round(insetWidth * aspect));
  if (insetHeight > maxHeight) {
    insetHeight = maxHeight;
    insetWidth = Math.max(1, Math.min(maxWidth, Math.round(insetHeight / aspect)));
  }
  const insetLeft = box.corner === 'tl' || box.corner === 'bl'
    ? margin
    : Math.max(0, width - margin - insetWidth);
  const insetTop = box.corner === 'tl' || box.corner === 'tr'
    ? margin
    : Math.max(0, height - margin - insetHeight);
  return {
    box,
    color: parseColor(box.borderColor),
    sourceLeft: Math.floor(box.x0 * width / sourceWidth),
    sourceTop: Math.floor(box.y0 * height / sourceHeight),
    sourceRight: Math.min(width - 1, Math.ceil((box.x1 + 1) * width / sourceWidth) - 1),
    sourceBottom: Math.min(height - 1, Math.ceil((box.y1 + 1) * height / sourceHeight) - 1),
    insetLeft,
    insetTop,
    insetWidth,
    insetHeight,
  };
}

/**
 * Composes source rectangles and magnified insets without mutating the input.
 * Coordinates remain in source pixels even when the supplied RGBA was resized.
 */
export function composeInsetsRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  insets: InsetBox[],
  sourceWidth = width,
  sourceHeight = height,
): Uint8ClampedArray {
  assertSize(width, '图像宽度');
  assertSize(height, '图像高度');
  assertSize(sourceWidth, '源图像宽度');
  assertSize(sourceHeight, '源图像高度');
  if (rgba.length !== width * height * 4) {
    throw new Error(`RGBA 长度应为 ${width * height * 4}，实际为 ${rgba.length}。`);
  }
  if (insets.length > 2) throw new Error('最多支持 2 个放大框。');
  const output = new Uint8ClampedArray(rgba);
  if (insets.length === 0) return output;
  const layouts = insets.map((box) => layoutInset(
    normalizeInsetBox(box, sourceWidth, sourceHeight),
    width,
    height,
    sourceWidth,
    sourceHeight,
  ));

  for (const layout of layouts) {
    strokeRect(
      output, width, height,
      layout.sourceLeft, layout.sourceTop, layout.sourceRight, layout.sourceBottom,
      layout.box.borderWidth, layout.color,
    );
  }
  for (const layout of layouts) {
    if (!layout.box.showConnector) continue;
    drawDashedLine(
      output, width, height,
      (layout.sourceLeft + layout.sourceRight) / 2,
      (layout.sourceTop + layout.sourceBottom) / 2,
      layout.insetLeft + layout.insetWidth / 2,
      layout.insetTop + layout.insetHeight / 2,
      layout.color,
    );
  }
  for (const layout of layouts) {
    const { box } = layout;
    for (let y = 0; y < layout.insetHeight; y += 1) {
      const sourceY = box.y0 + ((y + 0.5) / layout.insetHeight) * (box.y1 - box.y0 + 1) - 0.5;
      const renderedY = (sourceY + 0.5) * height / sourceHeight - 0.5;
      for (let x = 0; x < layout.insetWidth; x += 1) {
        const sourceX = box.x0 + ((x + 0.5) / layout.insetWidth) * (box.x1 - box.x0 + 1) - 0.5;
        const renderedX = (sourceX + 0.5) * width / sourceWidth - 0.5;
        const offset = ((layout.insetTop + y) * width + layout.insetLeft + x) * 4;
        for (let channel = 0; channel < 4; channel += 1) {
          output[offset + channel] = sample(
            rgba, width, height, renderedX, renderedY, box.interpolation, channel,
          );
        }
      }
    }
    strokeRect(
      output, width, height,
      layout.insetLeft, layout.insetTop,
      layout.insetLeft + layout.insetWidth - 1,
      layout.insetTop + layout.insetHeight - 1,
      box.borderWidth, layout.color,
    );
  }
  return output;
}
