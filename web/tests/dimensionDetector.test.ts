import { describe, expect, it } from 'vitest';
import { channelCount, DimensionError, HwcView, logicalShape } from '../src/core/dimensionDetector';

describe('DimensionDetector 零拷贝视图', () => {
  it('AUTO 与桌面版首尾维度规则一致', () => {
    expect(logicalShape([31, 64, 48]).layout).toBe('CHW');
    expect(logicalShape([64, 48, 31]).layout).toBe('HWC');
    expect(logicalShape([64, 48]).layout).toBe('2D');
    expect(channelCount([31, 64, 48])).toBe(31);
    expect(channelCount([64, 48, 31])).toBe(31);
  });

  it('HWC 使用原始行优先索引且不重排数据', () => {
    const data = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const view = new HwcView(data, [2, 2, 3], 'HWC');
    expect(view.data).toBe(data);
    expect([view.height, view.width, view.channels]).toEqual([2, 2, 3]);
    expect(view.spectrum(1, 0)).toEqual([7, 8, 9]);
    expect(Array.from(view.band(1))).toEqual([2, 5, 8, 11]);
  });

  it('CHW 通过步长访问同一数据', () => {
    const data = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const view = new HwcView(data, [3, 2, 2], 'CHW');
    expect(view.data).toBe(data);
    expect(view.spectrum(0, 1)).toEqual([2, 6, 10]);
    expect(Array.from(view.band(2))).toEqual([9, 10, 11, 12]);
  });

  it('AUTO squeeze 与非法维度行为明确', () => {
    expect(logicalShape([64, 1, 48, 1]).layout).toBe('2D');
    expect(() => logicalShape([16])).toThrow(DimensionError);
    expect(logicalShape([2, 3, 4, 5]).layout).toBe('NCHW');
    expect(() => logicalShape([2, 3, 4, 5, 6])).toThrow(DimensionError);
  });
});
