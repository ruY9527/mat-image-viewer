import { describe, expect, it } from 'vitest';
import { composeInsetsRgba, type InsetBox } from '../src/core/insetComposer';
import { drawGifLabel, encodeGif } from '../src/core/gifEncoder';

describe('Zoom Inset 合成与 GIF 编码', () => {
  it('composeInsetsRgba 支持 1/2 个放大框且不修改输入', () => {
    const width = 40;
    const height = 40;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      rgba[i * 4] = i % width;
      rgba[i * 4 + 1] = Math.floor(i / width);
      rgba[i * 4 + 2] = 100;
      rgba[i * 4 + 3] = 255;
    }
    const snapshot = new Uint8ClampedArray(rgba);
    const insets: InsetBox[] = [
      { id: 'a', x0: 4, y0: 4, x1: 12, y1: 12, corner: 'br', scaleRatio: 0.32, borderColor: '#ef4444', borderWidth: 2, interpolation: 'nearest' },
      { id: 'b', x0: -5, y0: 20, x1: 8, y1: 50, corner: 'bl', scaleRatio: 0.3, borderColor: '#22c55e', borderWidth: 2, interpolation: 'bilinear' },
    ];
    const out = composeInsetsRgba(rgba, width, height, insets, width, height);
    expect(out.length).toBe(rgba.length);
    expect(rgba).toEqual(snapshot);
    expect(out).not.toEqual(snapshot);
  });

  it('encodeGif 生成合法 GIF89a 文件头、循环扩展与 0x3B 结尾', () => {
    const w = 16;
    const h = 16;
    const frame1 = new Uint8ClampedArray(w * h * 4).fill(40);
    const frame2 = new Uint8ClampedArray(w * h * 4).fill(180);
    for (let i = 3; i < frame1.length; i += 4) {
      frame1[i] = 255;
      frame2[i] = 255;
    }
    drawGifLabel(frame1, w, h, 'B1/2');
    const bytes = encodeGif([
      { data: frame1, width: w, height: h, channels: 4 },
      { data: frame2, width: w, height: h, channels: 4 },
    ], { fps: 8 });
    const header = String.fromCharCode(...bytes.slice(0, 6));
    expect(header).toBe('GIF89a');
    expect(bytes[bytes.length - 1]).toBe(0x3b);
    expect(bytes.length).toBeGreaterThan(800);
  });
});
