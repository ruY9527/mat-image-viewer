export type GifChannels = 1 | 3 | 4;

export interface GifFrame {
  /** Interleaved gray, RGB, or RGBA pixels. One-channel data can be palette indices. */
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  channels?: GifChannels;
  /** RGB triplets, at most 256 colors. Only valid for one-channel indexed frames. */
  palette?: Uint8Array;
}

export interface GifEncodeOptions {
  fps?: number;
  /** 0 means infinite looping, encoded with the Netscape application extension. */
  loop?: number;
  signal?: AbortSignal;
  onProgress?: (completedFrames: number, totalFrames: number) => void;
}

export interface GifEncodeAsyncOptions extends GifEncodeOptions {
  yieldToUi?: () => Promise<void>;
}

function abortError(): Error {
  const error = new Error('GIF 导出已取消。');
  error.name = 'AbortError';
  return error;
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

function write16(target: number[], value: number): void {
  target.push(value & 0xff, (value >>> 8) & 0xff);
}

function grayscalePalette(): Uint8Array {
  const palette = new Uint8Array(256 * 3);
  for (let index = 0; index < 256; index += 1) {
    palette[index * 3] = index;
    palette[index * 3 + 1] = index;
    palette[index * 3 + 2] = index;
  }
  return palette;
}

function rgbPalette(): Uint8Array {
  const palette = new Uint8Array(256 * 3);
  let index = 0;
  for (let r = 0; r < 6; r += 1) {
    for (let g = 0; g < 6; g += 1) {
      for (let b = 0; b < 6; b += 1) {
        palette[index * 3] = Math.round(r * 255 / 5);
        palette[index * 3 + 1] = Math.round(g * 255 / 5);
        palette[index * 3 + 2] = Math.round(b * 255 / 5);
        index += 1;
      }
    }
  }
  for (let gray = 0; gray < 40; gray += 1) {
    const value = Math.round(gray * 255 / 39);
    palette[index * 3] = value;
    palette[index * 3 + 1] = value;
    palette[index * 3 + 2] = value;
    index += 1;
  }
  return palette;
}

function normalizePalette(palette: Uint8Array): Uint8Array {
  if (palette.length % 3 !== 0 || palette.length < 6 || palette.length > 768) {
    throw new Error('GIF 调色板必须包含 2–256 个 RGB 颜色。');
  }
  const output = new Uint8Array(768);
  output.set(palette);
  return output;
}

function palettesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function prepare(frames: GifFrame[]): {
  palette: Uint8Array;
  indexed: boolean;
  width: number;
  height: number;
} {
  if (frames.length === 0) throw new Error('GIF 至少需要一帧。');
  const width = frames[0].width;
  const height = frames[0].height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width > 65535 || height > 65535) {
    throw new Error('GIF 宽高必须是 1–65535 的整数。');
  }
  const indexed = frames.every((frame) => (frame.channels ?? 4) === 1);
  const firstPalette = frames[0].palette;
  for (const frame of frames) {
    const channels = frame.channels ?? 4;
    if (![1, 3, 4].includes(channels)) throw new Error('GIF 仅支持灰度、RGB 和 RGBA 帧。');
    if (frame.width !== width || frame.height !== height) throw new Error('GIF 所有帧的宽高必须一致。');
    if (frame.data.length !== width * height * channels) {
      throw new Error(`GIF 帧数据长度应为 ${width * height * channels}，实际为 ${frame.data.length}。`);
    }
    if (!indexed && (frame.channels ?? 4) === 1) throw new Error('GIF 索引帧与 RGB 帧不能混用。');
    if (indexed && !palettesEqual(firstPalette ?? new Uint8Array(), frame.palette ?? new Uint8Array())) {
      throw new Error('GIF 所有索引帧必须使用同一调色板。');
    }
  }
  return {
    palette: indexed ? normalizePalette(firstPalette ?? grayscalePalette()) : rgbPalette(),
    indexed,
    width,
    height,
  };
}

function nearestRgbIndex(r: number, g: number, b: number): number {
  const qr = Math.round(r / 51);
  const qg = Math.round(g / 51);
  const qb = Math.round(b / 51);
  const colorIndex = qr * 36 + qg * 6 + qb;
  const grayIndex = Math.round((r + g + b) / 3 / 255 * 39);
  const grayValue = Math.round(grayIndex * 255 / 39);
  const colorDistance = (r - qr * 51) ** 2 + (g - qg * 51) ** 2 + (b - qb * 51) ** 2;
  const grayDistance = (r - grayValue) ** 2 + (g - grayValue) ** 2 + (b - grayValue) ** 2;
  return grayDistance < colorDistance ? 216 + grayIndex : colorIndex;
}

function indexedPixels(frame: GifFrame, indexed: boolean): Uint8Array {
  const channels = frame.channels ?? 4;
  const count = frame.width * frame.height;
  const output = new Uint8Array(count);
  if (indexed) {
    output.set(frame.data);
    return output;
  }
  for (let pixel = 0; pixel < count; pixel += 1) {
    const offset = pixel * channels;
    const alpha = channels === 4 ? frame.data[offset + 3] / 255 : 1;
    const r = Math.round(frame.data[offset] * alpha);
    const g = Math.round(frame.data[offset + 1] * alpha);
    const b = Math.round(frame.data[offset + 2] * alpha);
    output[pixel] = nearestRgbIndex(r, g, b);
  }
  return output;
}

function lzwEncode(indices: Uint8Array): Uint8Array {
  const minCodeSize = 8;
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  const bytes: number[] = [];
  let bitBuffer = 0;
  let bitCount = 0;
  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;
  let dictionary = new Map<number, number>();

  const emit = (code: number): void => {
    bitBuffer |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      bytes.push(bitBuffer & 0xff);
      bitBuffer >>>= 8;
      bitCount -= 8;
    }
  };
  const reset = (): void => {
    dictionary = new Map<number, number>();
    codeSize = minCodeSize + 1;
    nextCode = endCode + 1;
  };

  emit(clearCode);
  let prefix = indices[0];
  for (let index = 1; index < indices.length; index += 1) {
    const value = indices[index];
    const key = (prefix << 8) | value;
    const existing = dictionary.get(key);
    if (existing !== undefined) {
      prefix = existing;
      continue;
    }
    emit(prefix);
    if (nextCode < 4096) {
      dictionary.set(key, nextCode);
      nextCode += 1;
      if (nextCode === (1 << codeSize) && codeSize < 12) codeSize += 1;
    }
    if (nextCode === 4096) {
      emit(clearCode);
      reset();
    }
    prefix = value;
  }
  emit(prefix);
  emit(endCode);
  if (bitCount > 0) bytes.push(bitBuffer & 0xff);

  const blocks: number[] = [];
  for (let offset = 0; offset < bytes.length; offset += 255) {
    const length = Math.min(255, bytes.length - offset);
    blocks.push(length, ...bytes.slice(offset, offset + length));
  }
  blocks.push(0);
  return Uint8Array.from(blocks);
}

interface EncodedGif {
  header: number[];
  palette: Uint8Array;
  indexed: boolean;
  width: number;
  height: number;
  delay: number;
}

function beginGif(frames: GifFrame[], options: GifEncodeOptions): EncodedGif {
  const fps = options.fps ?? 8;
  if (!Number.isFinite(fps) || fps < 2 || fps > 20) throw new Error('GIF FPS 必须在 2–20 之间。');
  const { palette, indexed, width, height } = prepare(frames);
  const header = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
  write16(header, width);
  write16(header, height);
  header.push(0xf7, 0, 0); // Global 256-color table, 8-bit color resolution.
  header.push(0x21, 0xff, 0x0b);
  for (const char of 'NETSCAPE2.0') header.push(char.charCodeAt(0));
  const loop = Math.max(0, Math.min(65535, Math.round(options.loop ?? 0)));
  header.push(0x03, 0x01);
  write16(header, loop);
  header.push(0);
  return { header, palette, indexed, width, height, delay: Math.max(2, Math.round(100 / fps)) };
}

function appendFrame(output: number[], encoded: EncodedGif, frame: GifFrame): void {
  output.push(0x21, 0xf9, 0x04, 0x04);
  write16(output, encoded.delay);
  output.push(0, 0);
  output.push(0x2c);
  write16(output, 0);
  write16(output, 0);
  write16(output, encoded.width);
  write16(output, encoded.height);
  output.push(0, 8);
  const compressed = lzwEncode(indexedPixels(frame, encoded.indexed));
  for (const byte of compressed) output.push(byte);
}

export function encodeGif(frames: GifFrame[], options: GifEncodeOptions = {}): Uint8Array {
  const encoded = beginGif(frames, options);
  const output = [...encoded.header];
  for (let index = 0; index < encoded.palette.length; index += 1) output.push(encoded.palette[index]);
  for (let index = 0; index < frames.length; index += 1) {
    checkAbort(options.signal);
    appendFrame(output, encoded, frames[index]);
    options.onProgress?.(index + 1, frames.length);
  }
  output.push(0x3b);
  return Uint8Array.from(output);
}

export async function encodeGifAsync(
  frames: GifFrame[],
  options: GifEncodeAsyncOptions = {},
): Promise<Uint8Array> {
  const encoded = beginGif(frames, options);
  const output = [...encoded.header];
  for (let index = 0; index < encoded.palette.length; index += 1) output.push(encoded.palette[index]);
  for (let index = 0; index < frames.length; index += 1) {
    checkAbort(options.signal);
    appendFrame(output, encoded, frames[index]);
    options.onProgress?.(index + 1, frames.length);
    await (options.yieldToUi?.() ?? Promise.resolve());
  }
  checkAbort(options.signal);
  output.push(0x3b);
  return Uint8Array.from(output);
}

const FONT: Record<string, string[]> = {
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
};

/** Draws an ASCII Band/Frame label directly into RGBA, without a DOM canvas. */
export function drawGifLabel(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  label: string,
): void {
  if (rgba.length !== width * height * 4) throw new Error('GIF 角标的 RGBA 尺寸不匹配。');
  const scale = width >= 256 ? 2 : 1;
  const text = label.toUpperCase();
  const padding = 2 * scale;
  const boxWidth = Math.min(width, text.length * 6 * scale + padding * 2);
  const boxHeight = Math.min(height, 7 * scale + padding * 2);
  for (let y = 0; y < boxHeight; y += 1) {
    for (let x = 0; x < boxWidth; x += 1) {
      const offset = (y * width + x) * 4;
      rgba[offset] = Math.round(rgba[offset] * 0.25);
      rgba[offset + 1] = Math.round(rgba[offset + 1] * 0.25);
      rgba[offset + 2] = Math.round(rgba[offset + 2] * 0.25);
      rgba[offset + 3] = 255;
    }
  }
  for (let charIndex = 0; charIndex < text.length; charIndex += 1) {
    const glyph = FONT[text[charIndex]] ?? FONT['?'];
    for (let row = 0; row < 7; row += 1) {
      for (let column = 0; column < 5; column += 1) {
        if (glyph[row][column] !== '1') continue;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            const x = padding + charIndex * 6 * scale + column * scale + dx;
            const y = padding + row * scale + dy;
            if (x >= width || y >= height) continue;
            const offset = (y * width + x) * 4;
            rgba[offset] = 255;
            rgba[offset + 1] = 255;
            rgba[offset + 2] = 255;
            rgba[offset + 3] = 255;
          }
        }
      }
    }
  }
}
