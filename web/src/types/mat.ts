/** 数值 TypedArray；BigInt 类型仅在读取 MAT int64/uint64 时使用。 */
export type NumericArray =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array
  | BigInt64Array
  | BigUint64Array;

export interface Statistics {
  min: number;
  max: number;
  mean: number;
  std: number;
  nanCount: number;
  infiniteCount: number;
  finiteCount: number;
}

export interface MatVariable {
  /** 顶层变量名或 parent/field、parent[i] 形式的嵌套路径。 */
  name: string;
  /** 已转换为 C Row-Major 的扁平数据；v7.3 首次加载前为空。 */
  data?: NumericArray;
  /** v7.3 懒加载入口；每次调用后关闭并删除 MEMFS 临时文件。 */
  loader?: () => Promise<{ data: NumericArray; shape: number[]; imag?: Float32Array | Float64Array }>;
  /** AUTO_SQUEEZE 后的逻辑 Shape。 */
  shape: number[];
  /** 与 NumPy 对齐的类型名，如 float32、float64、uint16。 */
  dtype: string;
  /** 复数矩阵的虚部；默认显示模值。 */
  imag?: Float32Array | Float64Array;
  stats?: Statistics;
}

export interface MatFile {
  name: string;
  size: number;
  /** MAT v5/v7.3 and Stage 2 scientific data formats. */
  format: 'v5' | 'v7.3' | 'npy' | 'npz' | 'h5' | 'tiff' | 'envi';
  variables: MatVariable[];
  parseTime?: number;
}

export function elementCount(shape: readonly number[]): number {
  return shape.reduce((count, size) => count * size, 1);
}

export function numericValue(data: NumericArray, index: number): number {
  const value = data[index];
  return typeof value === 'bigint' ? Number(value) : value;
}

export function variableBytes(variable: MatVariable): number {
  return (variable.data?.byteLength ?? 0) + (variable.imag?.byteLength ?? 0);
}

export function matFileBytes(file: MatFile): number {
  const loadedBytes = file.variables.reduce((total, variable) => total + variableBytes(variable), 0);
  // v7.3/通用 HDF5 的懒加载闭包或 Worker 保留原始字节；其余格式已完整解析。
  return loadedBytes + (file.format === 'v7.3' || file.format === 'h5' ? file.size : 0);
}
