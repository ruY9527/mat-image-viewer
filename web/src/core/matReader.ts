import type { MatFile, MatVariable } from '../types/mat';
import { MatReadError, errorMessage } from './readers/errors';
import { isHdf5, readMatData } from './readers/matDataReader';
import { readerRegistry } from './readers/registry';
import type { DataFileInput } from './readers/types';

const pendingLoads = new WeakMap<MatVariable, Promise<MatVariable>>();

/** 同一变量的并发访问共享一次 HDF5 读取；成功后缓存 Row-Major 数据。 */
export async function ensureVariableLoaded(variable: MatVariable): Promise<MatVariable> {
  if (variable.data) return variable;
  if (!variable.loader) throw new MatReadError(`变量 ${variable.name} 没有可用数据或加载器`);
  const pending = pendingLoads.get(variable);
  if (pending) return pending;
  const loading = variable.loader().then((loaded) => {
    variable.data = loaded.data;
    variable.shape = loaded.shape;
    if (loaded.imag) variable.imag = loaded.imag;
    return variable;
  }).finally(() => pendingLoads.delete(variable));
  pendingLoads.set(variable, loading);
  return loading;
}

export { isHdf5, MatReadError };
export type { DataFileInput } from './readers/types';
export { readerRegistry, ReaderRegistry } from './readers/registry';

/** Legacy MAT-only API: v5 eager, v7.3 lazy, with the historical error prefix. */
export async function parseMat(input: ArrayBuffer | Uint8Array, name = 'local.mat'): Promise<MatFile> {
  const started = Date.now();
  try {
    const result = await readMatData(input, name);
    result.parseTime = Date.now() - started;
    return result;
  } catch (error) {
    if (error instanceof MatReadError) throw error;
    throw new MatReadError(`MAT 文件解析失败：${errorMessage(error)}`);
  }
}

/** Backward-compatible MAT alias for callers that do not need format dispatch. */
export const readMatFile = parseMat;

/** Unified pure-memory entry used by the Worker for every registered format. */
export async function readDataFile(input: DataFileInput): Promise<MatFile> {
  const started = Date.now();
  try {
    const result = await readerRegistry.read(input);
    result.parseTime = Date.now() - started;
    return result;
  } catch (error) {
    if (error instanceof MatReadError) throw error;
    throw new MatReadError(`${input.name} 解析失败：${errorMessage(error)}`);
  }
}
