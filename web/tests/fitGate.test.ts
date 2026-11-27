import { describe, expect, it } from 'vitest';
import { createFitGate, displayTargetKey } from '../src/utils/fitGate';

describe('fitGate（BUG-05 自动 Fit 去重）', () => {
  it('同一显示目标只 Fit 一次，参数微调不重置视图', () => {
    const gate = createFitGate();
    const key = displayTargetKey('file-a', 'HSI', 48, 64);
    expect(key).toBe('file-a:HSI:48x64');
    expect(gate.shouldFit(key)).toBe(true);
    // 第二次渲染（波段/调色板变化导致 result 重建）不应再次 Fit。
    expect(gate.shouldFit(key)).toBe(false);
    expect(gate.shouldFit(key)).toBe(false);
    expect(gate.current()).toBe(key);
  });

  it('切换文件或变量时立即重新 Fit', () => {
    const gate = createFitGate();
    expect(gate.shouldFit(displayTargetKey('file-a', 'HSI', 48, 64))).toBe(true);
    expect(gate.shouldFit(displayTargetKey('file-a', 'PAN', 48, 64))).toBe(true);
    expect(gate.shouldFit(displayTargetKey('file-b', 'PAN', 48, 64))).toBe(true);
    // 回到旧目标同样视为新目标，保证切回去也能看到完整画面。
    expect(gate.shouldFit(displayTargetKey('file-a', 'HSI', 48, 64))).toBe(true);
  });

  it('源尺寸变化时重新 Fit，源尺寸未就绪时不 Fit', () => {
    const gate = createFitGate();
    expect(gate.shouldFit(displayTargetKey('file-a', 'HSI', 48, 64))).toBe(true);
    expect(gate.shouldFit(displayTargetKey('file-a', 'HSI', 96, 128))).toBe(true);
    // result 尚未就绪：key 为 null，不 Fit，并清空闸门等下一次就绪重新 Fit。
    expect(gate.shouldFit(null)).toBe(false);
    expect(gate.current()).toBeNull();
    expect(gate.shouldFit(displayTargetKey('file-a', 'HSI', 96, 128))).toBe(true);
  });

  it('缺少文件、变量或非法尺寸时不产生显示目标', () => {
    expect(displayTargetKey(null, 'HSI', 48, 64)).toBeNull();
    expect(displayTargetKey('file-a', null, 48, 64)).toBeNull();
    expect(displayTargetKey('file-a', 'HSI', 0, 64)).toBeNull();
    expect(displayTargetKey('file-a', 'HSI', Number.NaN, 64)).toBeNull();
    expect(displayTargetKey('file-a', 'HSI')).toBeNull();
  });

  it('reset 后允许再次 Fit', () => {
    const gate = createFitGate();
    const key = displayTargetKey('file-a', 'HSI', 48, 64);
    expect(gate.shouldFit(key)).toBe(true);
    expect(gate.shouldFit(key)).toBe(false);
    gate.reset();
    expect(gate.current()).toBeNull();
    expect(gate.shouldFit(key)).toBe(true);
  });
});
