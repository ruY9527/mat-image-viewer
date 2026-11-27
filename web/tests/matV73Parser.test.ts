import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseMatV73 } from '../src/core/matV73Parser';
import reference from './python_reference.json';

const demo = () => new Uint8Array(readFileSync(resolve(__dirname, '../public/samples/demo_v73.mat')));
const expected = reference.find((item) => item.file === 'demo_v73.mat')!;

function sampleIndex(coords: number[], shape: number[]): number {
  return coords.reduce((index, coordinate, axis) => index * shape[axis] + coordinate, 0);
}

describe('MAT v7.3 / HDF5 按需解析', () => {
  it('只读元数据、跳过 #refs#，并按桌面版反转轴', async () => {
    const file = await parseMatV73(demo(), 'demo_v73.mat');
    expect(file.format).toBe('v7.3');
    expect(file.variables.map((item) => item.name)).toEqual(expected.variables.map((item) => item.name));
    const hsi = file.variables.find((item) => item.name === 'HSI')!;
    const hsiReference = expected.variables.find((item) => item.name === 'HSI')!;
    expect(hsi.shape).toEqual(hsiReference.shape);
    expect(hsi.dtype).toBe(hsiReference.dtype);
    expect(hsi.data).toBeUndefined();
  });

  it('首次访问执行真实行优先重排，数值与 Python 一致', async () => {
    const file = await parseMatV73(demo());
    for (const variableReference of expected.variables) {
      const variable = file.variables.find((item) => item.name === variableReference.name)!;
      const loaded = await variable.loader!();
      expect(loaded.shape).toEqual(variableReference.shape);
      for (const sample of variableReference.samples) {
        expect(sample.value).not.toBeNull();
        const index = sampleIndex(sample.coords, variableReference.shape);
        expect(loaded.data[index]).toBeCloseTo(sample.value!, 5);
      }
      expect(loaded.data.length).toBe(variableReference.shape.reduce((count, size) => count * size, 1));
    }
  });

  it('递归遍历嵌套 Group，保留完整路径并跳过任意层级保留组', async () => {
    const bytes = new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/nested_v73.mat')));
    const file = await parseMatV73(bytes, 'nested_v73.mat');
    expect(file.variables.map((item) => item.name)).toEqual(['root', 'science/deep/cube']);
    expect(file.variables.map((item) => item.shape)).toEqual([[4, 2, 3], [4, 2, 3]]);
    const root = await file.variables[0].loader!();
    const nested = await file.variables[1].loader!();
    expect(root.data[sampleIndex([3, 1, 2], [4, 2, 3])]).toBe(23);
    expect(nested.data[sampleIndex([3, 1, 2], [4, 2, 3])]).toBe(123);
  });

  it('解析与每次加载均调用 close/unlink，可重复读取', async () => {
    const nodeSpecifier = 'h5wasm/node';
    const h5 = await import(/* @vite-ignore */ nodeSpecifier);
    const { FS } = await h5.ready;
    const closeSpy = vi.spyOn(h5.File.prototype, 'close');
    const unlinkSpy = vi.spyOn(FS, 'unlink');
    try {
      const file = await parseMatV73(demo());
      const hsi = file.variables.find((item) => item.name === 'HSI')!;
      const first = await hsi.loader!();
      const second = await hsi.loader!();
      const firstPrefix = Array.from({ length: 8 }, (_, index) => Number(first.data[index]));
      const secondPrefix = Array.from({ length: 8 }, (_, index) => Number(second.data[index]));
      expect(secondPrefix).toEqual(firstPrefix);
      // 元数据解析一次 + 两次懒加载；不读取其他并行测试的 MEMFS 目录瞬态。
      expect(closeSpy).toHaveBeenCalledTimes(3);
      expect(unlinkSpy).toHaveBeenCalledTimes(3);
    } finally {
      closeSpy.mockRestore();
      unlinkSpy.mockRestore();
    }
  });

  // BUG-02 回归：`h5wasm/node` 的 FS 是 NODERAWFS，直接映射宿主文件系统。
  // 曾经把临时文件写到 `/mat-image-*.mat`，在非 root 的 CI 上会因写入根目录失败。
  it('Node 环境把临时 HDF5 写入系统临时目录，而不是文件系统根目录', async () => {
    const nodeSpecifier = 'h5wasm/node';
    const h5 = await import(/* @vite-ignore */ nodeSpecifier);
    const { FS } = await h5.ready;
    const writeSpy = vi.spyOn(FS, 'writeFile');
    const unlinkSpy = vi.spyOn(FS, 'unlink');
    try {
      const file = await parseMatV73(demo());
      const hsi = file.variables.find((item) => item.name === 'HSI')!;
      await hsi.loader!();
      const written = writeSpy.mock.calls.map(([path]) => String(path));
      const removed = unlinkSpy.mock.calls.map(([path]) => String(path));
      expect(written.length).toBe(2);
      expect(removed.length).toBe(2);
      const tempRoot = tmpdir();
      for (const target of written) {
        expect(target.startsWith(tempRoot)).toBe(true);
        expect(target.startsWith('/')).toBe(false);
        expect(basename(target)).toMatch(/^mat-image-\d+-\d+\.mat$/);
      }
      // 写入与删除必须成对，避免临时文件残留。
      expect(removed.sort()).toEqual(written.sort());
    } finally {
      writeSpy.mockRestore();
      unlinkSpy.mockRestore();
    }
  });
});
