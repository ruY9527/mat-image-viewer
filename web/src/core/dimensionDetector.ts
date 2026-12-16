import { numericValue, type MatVariable, type NumericArray } from '../types/mat';
import type { DimensionMode } from '../types/settings';

export type Layout = '2D' | 'HWC' | 'CHW' | 'NHWC' | 'NCHW';

export class DimensionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DimensionError';
  }
}

export function squeezeShape(shape: readonly number[]): number[] {
  return shape.filter((size) => size !== 1);
}

export function detectLayout(shape: readonly number[], mode: DimensionMode = 'AUTO'): Layout {
  const squeezed = squeezeShape(shape);
  if (squeezed.length === 2) return '2D';
  if (squeezed.length !== 3 && squeezed.length !== 4) {
    throw new DimensionError(`不支持 ${squeezed.length} 维数组，仅支持 2D / 3D / 4D 图像数据`);
  }
  if (squeezed.length === 4) {
    if (mode === 'HWC') return 'NHWC';
    if (mode === 'CHW') return 'NCHW';
    return squeezed[1] < squeezed[3] ? 'NCHW' : 'NHWC';
  }
  if (mode === 'HWC' || mode === 'CHW') return mode;
  return squeezed[0] < squeezed[2] ? 'CHW' : 'HWC';
}

export function logicalShape(shape: readonly number[], mode: DimensionMode = 'AUTO') {
  const squeezed = squeezeShape(shape);
  const layout = detectLayout(squeezed, mode);
  if (layout === '2D') {
    return { frames: 1, height: squeezed[0], width: squeezed[1], channels: 1, layout };
  }
  if (layout === 'NHWC') {
    return {
      frames: squeezed[0], height: squeezed[1], width: squeezed[2], channels: squeezed[3], layout,
    };
  }
  if (layout === 'NCHW') {
    return {
      frames: squeezed[0], height: squeezed[2], width: squeezed[3], channels: squeezed[1], layout,
    };
  }
  return layout === 'CHW'
    ? { frames: 1, height: squeezed[1], width: squeezed[2], channels: squeezed[0], layout }
    : { frames: 1, height: squeezed[0], width: squeezed[1], channels: squeezed[2], layout };
}

export function channelCount(shape: readonly number[], mode: DimensionMode = 'AUTO'): number {
  return logicalShape(shape, mode).channels;
}

/**
 * 原始 Row-Major 数据上的零拷贝 HWC 视图。
 * CHW/HWC 与 NCHW/NHWC 切换只改变索引步长，不复制或转置数组。
 */
export class HwcView {
  readonly height: number;
  readonly width: number;
  readonly channels: number;
  readonly frames: number;
  readonly frameIndex: number;
  readonly frameStride: number;
  readonly frameOffset: number;
  readonly layout: Layout;

  constructor(
    readonly data: NumericArray,
    readonly shape: readonly number[],
    readonly mode: DimensionMode = 'AUTO',
    readonly imag?: Float32Array | Float64Array,
    frameIndex = 0,
  ) {
    const logical = logicalShape(shape, mode);
    this.height = logical.height;
    this.width = logical.width;
    this.channels = logical.channels;
    this.frames = logical.frames;
    this.frameIndex = Number.isFinite(frameIndex)
      ? Math.max(0, Math.min(this.frames - 1, Math.trunc(frameIndex)))
      : 0;
    this.frameStride = this.height * this.width * this.channels;
    this.frameOffset = this.frameIndex * this.frameStride;
    this.layout = logical.layout;
  }

  static fromVariable(variable: MatVariable, mode: DimensionMode = 'AUTO', frameIndex = 0): HwcView {
    if (!variable.data) throw new DimensionError(`变量 ${variable.name} 尚未完成数据加载`);
    return new HwcView(variable.data, variable.shape, mode, variable.imag, frameIndex);
  }

  index(y: number, x: number, channel: number): number {
    const frameLocalIndex = this.layout === 'CHW' || this.layout === 'NCHW'
      ? (channel * this.height + y) * this.width + x
      : (y * this.width + x) * this.channels + channel;
    return this.frameOffset + frameLocalIndex;
  }

  sample(y: number, x: number, channel: number): number {
    return numericValue(this.data, this.index(y, x, channel));
  }

  spectrum(y: number, x: number): number[] {
    return Array.from({ length: this.channels }, (_, channel) => this.sample(y, x, channel));
  }

  band(channel: number): Float64Array {
    const index = Math.max(0, Math.min(this.channels - 1, Math.trunc(channel)));
    const output = new Float64Array(this.height * this.width);
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        output[y * this.width + x] = this.sample(y, x, index);
      }
    }
    return output;
  }
}
