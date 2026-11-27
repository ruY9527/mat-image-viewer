import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ensureVariableLoaded, isHdf5, MatReadError, parseMat } from '../src/core/matReader';
import { computeStatistics } from '../src/core/statistics';
import references from './python_reference.json';

function sampleIndex(coords: number[], shape: number[]): number {
  return coords.reduce((index, coordinate, axis) => index * shape[axis] + coordinate, 0);
}

describe('统一 MAT 入口与 Python 基准', () => {
  for (const expected of references) {
    it(`${expected.file} 的变量、Shape、dtype、统计与采样像素全部对齐`, async () => {
      const bytes = new Uint8Array(readFileSync(new URL(`../public/samples/${expected.file}`, import.meta.url)));
      expect(isHdf5(bytes)).toBe(expected.format === 'v7.3');
      const file = await parseMat(bytes, expected.file);
      expect(file.format).toBe(expected.format);
      expect(file.size).toBe(bytes.byteLength);
      expect(file.variables.map((item) => item.name)).toEqual(expected.variables.map((item) => item.name));

      for (const expectedVariable of expected.variables) {
        const variable = file.variables.find((item) => item.name === expectedVariable.name)!;
        if (expected.format === 'v7.3') expect(variable.data).toBeUndefined();
        await ensureVariableLoaded(variable);
        expect(variable.shape).toEqual(expectedVariable.shape);
        expect(variable.dtype).toBe(expectedVariable.dtype);
        const stats = computeStatistics(variable.data!);
        expect(stats.min).toBeCloseTo(expectedVariable.stats.min, 5);
        expect(stats.max).toBeCloseTo(expectedVariable.stats.max, 5);
        expect(stats.mean).toBeCloseTo(expectedVariable.stats.mean, 5);
        expect(stats.std).toBeCloseTo(expectedVariable.stats.std, 5);
        for (const sample of expectedVariable.samples) {
          const index = sampleIndex(sample.coords, expectedVariable.shape);
          expect(Number(variable.data![index])).toBe(sample.value);
        }
      }
    });
  }

  it('v7.3 并发加载只读一次并复用数据', async () => {
    const bytes = new Uint8Array(readFileSync(new URL('../public/samples/demo_v73.mat', import.meta.url)));
    const file = await parseMat(bytes);
    const hsi = file.variables.find((item) => item.name === 'HSI')!;
    const originalLoader = hsi.loader!;
    let calls = 0;
    hsi.loader = () => {
      calls += 1;
      return originalLoader();
    };
    const [first, second] = await Promise.all([ensureVariableLoaded(hsi), ensureVariableLoaded(hsi)]);
    expect(first).toBe(hsi);
    expect(second).toBe(hsi);
    expect(calls).toBe(1);
    await ensureVariableLoaded(hsi);
    expect(calls).toBe(1);
  });

  it('非法文件给出统一错误', async () => {
    await expect(parseMat(new Uint8Array(16))).rejects.toBeInstanceOf(MatReadError);
  });
});
