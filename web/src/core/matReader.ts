import type { MatFile, MatVariable } from '../types/mat';
import { parseMatV5 } from './matV5Parser';
import { parseMatV73 } from './matV73Parser';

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

export class MatReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MatReadError';
  }
}

export function isHdf5(bytes: Uint8Array): boolean {
  const signature = [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a];
  return bytes.length >= 8 && signature.every((byte, index) => bytes[index] === byte);
}

/** 纯内存统一入口：v5 同步解析，v7.3 仅建立按需加载元数据。 */
export async function parseMat(input: ArrayBuffer | Uint8Array, name = 'local.mat'): Promise<MatFile> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const started = Date.now();
  try {
    const result = isHdf5(bytes)
      ? await parseMatV73(bytes, name)
      : parseMatV5(bytes, name);
    result.parseTime = Date.now() - started;
    return result;
  } catch (error) {
    if (error instanceof MatReadError) throw error;
    throw new MatReadError(`MAT 文件解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
