import { describe, expect, it } from 'vitest';
import { computeStatistics } from '../src/core/statistics';

describe('统计边界', () => {
  it('过滤 NaN/Inf 并计算总体标准差', () => {
    expect(computeStatistics([0, 1, 2, 3, Number.NaN, Number.POSITIVE_INFINITY])).toMatchObject({
      min: 0, max: 3, mean: 1.5, std: Math.sqrt(1.25), nanCount: 1, infiniteCount: 1, finiteCount: 4,
    });
  });

  it('全无效返回 NaN 统计和准确计数', () => {
    const result = computeStatistics([Number.NaN, Number.NEGATIVE_INFINITY]);
    expect(Number.isNaN(result.mean)).toBe(true);
    expect(result.nanCount).toBe(1);
    expect(result.infiniteCount).toBe(1);
  });

  it('与真实 demo 的 Python min/max/mean/std 对齐在核心测试中复核', () => {
    const result = computeStatistics(new Float32Array([1, 2, 3]));
    expect(result.mean).toBe(2);
    expect(result.std).toBeCloseTo(Math.sqrt(2 / 3), 14);
  });
});
