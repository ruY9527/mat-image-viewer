import { describe, expect, it } from 'vitest';
import { matFileBytes, type MatFile } from '../src/types/mat';

describe('MAT 文件驻留字节口径', () => {
  it('v5 仅计仍驻留的已解析数据，不重复计已转移的输入', () => {
    const file: MatFile = {
      name: 'v5.mat', size: 1024, format: 'v5',
      variables: [{ name: 'x', shape: [2, 2], dtype: 'float64', data: new Float64Array(4) }],
    };
    expect(matFileBytes(file)).toBe(32);
  });

  it('v7.3 元数据也计原始 HDF5 字节，加载后叠加真实数据', () => {
    const file: MatFile = {
      name: 'v73.mat', size: 1024, format: 'v7.3',
      variables: [{ name: 'x', shape: [2, 2], dtype: 'float64' }],
    };
    expect(matFileBytes(file)).toBe(1024);
    file.variables[0].data = new Float64Array(4);
    expect(matFileBytes(file)).toBe(1056);
  });
});
