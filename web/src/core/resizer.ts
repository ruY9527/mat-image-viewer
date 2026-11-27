import type { Interpolation } from '../types/settings';

export interface RasterPlane {
  data: Float64Array;
  width: number;
  height: number;
  channels: 1 | 3;
}

function cubicWeight(value: number): number {
  const x = Math.abs(value);
  if (x <= 1) return 1.5 * x ** 3 - 2.5 * x ** 2 + 1;
  if (x < 2) return -0.5 * x ** 3 + 2.5 * x ** 2 - 4 * x + 2;
  return 0;
}

function sample(source: RasterPlane, x: number, y: number, channel: number): number {
  const cx = Math.max(0, Math.min(source.width - 1, x));
  const cy = Math.max(0, Math.min(source.height - 1, y));
  return source.data[(cy * source.width + cx) * source.channels + channel];
}

/** OpenCV 风格半像素中心映射，支持 nearest / bilinear / bicubic。 */
export function resizeRaster(
  source: RasterPlane,
  outputWidth: number,
  outputHeight: number,
  interpolation: Interpolation = 'bilinear',
): RasterPlane {
  const width = Math.max(1, Math.trunc(outputWidth));
  const height = Math.max(1, Math.trunc(outputHeight));
  if (width === source.width && height === source.height) {
    return { ...source, data: new Float64Array(source.data) };
  }
  const data = new Float64Array(width * height * source.channels);
  const scaleX = source.width / width;
  const scaleY = source.height / height;

  for (let y = 0; y < height; y += 1) {
    const sourceY = (y + 0.5) * scaleY - 0.5;
    for (let x = 0; x < width; x += 1) {
      const sourceX = (x + 0.5) * scaleX - 0.5;
      for (let channel = 0; channel < source.channels; channel += 1) {
        let value: number;
        if (interpolation === 'nearest') {
          value = sample(source, Math.floor(sourceX + 0.5), Math.floor(sourceY + 0.5), channel);
        } else if (interpolation === 'bicubic') {
          const baseX = Math.floor(sourceX);
          const baseY = Math.floor(sourceY);
          value = 0;
          for (let dy = -1; dy <= 2; dy += 1) {
            for (let dx = -1; dx <= 2; dx += 1) {
              value += sample(source, baseX + dx, baseY + dy, channel)
                * cubicWeight(sourceX - baseX - dx)
                * cubicWeight(sourceY - baseY - dy);
            }
          }
        } else {
          const x0 = Math.floor(sourceX);
          const y0 = Math.floor(sourceY);
          const fx = sourceX - x0;
          const fy = sourceY - y0;
          const top = sample(source, x0, y0, channel) * (1 - fx)
            + sample(source, x0 + 1, y0, channel) * fx;
          const bottom = sample(source, x0, y0 + 1, channel) * (1 - fx)
            + sample(source, x0 + 1, y0 + 1, channel) * fx;
          value = top * (1 - fy) + bottom * fy;
        }
        data[(y * width + x) * source.channels + channel] = value;
      }
    }
  }
  return { data, width, height, channels: source.channels };
}

export function mapDisplayToSource(
  x: number,
  y: number,
  renderWidth: number,
  renderHeight: number,
  sourceWidth: number,
  sourceHeight: number,
): [number, number] {
  if (renderWidth <= 0 || renderHeight <= 0 || sourceWidth <= 0 || sourceHeight <= 0) {
    throw new RangeError('图像尺寸必须为正数');
  }
  // 与 resizeRaster 的 OpenCV 半像素中心模型一致；缩小时不能退化为 x*比例。
  return [
    Math.max(0, Math.min(sourceWidth - 1, Math.floor((x + 0.5) * sourceWidth / renderWidth))),
    Math.max(0, Math.min(sourceHeight - 1, Math.floor((y + 0.5) * sourceHeight / renderHeight))),
  ];
}
