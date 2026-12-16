import type { MatFile, MatVariable, NumericArray } from '../types/mat';
import { squeezeShape } from './dimensionDetector';

type H5Dataset = {
  shape: number[];
  dtype: string;
  value: NumericArray;
};
type H5Node = H5Dataset | H5Group | null;
type H5Group = {
  keys(): string[];
  get(path: string): H5Node;
};
type H5File = H5Group & {
  close(): void;
};
type H5Module = {
  ready: Promise<{ FS: {
    writeFile(path: string, data: Uint8Array): void;
    unlink(path: string): void;
  } }>;
  File: new (path: string, mode: string) => H5File;
};

let h5Promise: Promise<{ h5: H5Module; FS: H5Module extends never ? never : {
  writeFile(path: string, data: Uint8Array): void;
  unlink(path: string): void;
} }> | undefined;
let fileSequence = 0;

async function loadH5(): Promise<{ h5: H5Module; FS: { writeFile(path: string, data: Uint8Array): void; unlink(path: string): void } }> {
  if (!h5Promise) {
    h5Promise = (async () => {
      const isNode = typeof window === 'undefined' && typeof process !== 'undefined' && Boolean(process.versions?.node);
      let h5: H5Module;
      if (isNode) {
        // Node 26 内置 navigator 与当前 h5wasm 的环境检测冲突，仅在模块初始化期间屏蔽。
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
        if (descriptor?.configurable) Reflect.deleteProperty(globalThis, 'navigator');
        try {
          const nodeSpecifier = 'h5wasm/node';
          h5 = await import(/* @vite-ignore */ nodeSpecifier) as H5Module;
          const { FS } = await h5.ready;
          return { h5, FS };
        } finally {
          if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
        }
      }
      h5 = await import('h5wasm') as unknown as H5Module;
      const { FS } = await h5.ready;
      return { h5, FS };
    })();
  }
  return h5Promise;
}

function dtypeName(dtype: string): string {
  if (typeof dtype !== 'string') throw new Error('不支持 compound/array dtype');
  const names: Record<string, string> = {
    // h5wasm 的 NumPy 风格短码：大小写区分有符号与无符号整数。
    b: 'int8', B: 'uint8', h: 'int16', H: 'uint16',
    i: 'int32', I: 'uint32', q: 'int64', Q: 'uint64',
    f: 'float32', d: 'float64',
    // 同时接受完整 NumPy dtype，便于不同 h5wasm 版本兼容。
    f4: 'float32', f8: 'float64', i1: 'int8', u1: 'uint8',
    i2: 'int16', u2: 'uint16', i4: 'int32', u4: 'uint32',
    i8: 'int64', u8: 'uint64',
  };
  const code = dtype.replace(/[<>=|]/g, '');
  if (!names[code]) throw new Error(`不支持的 HDF5 数值类型：${dtype}`);
  return names[code];
}

function transposeFromHdf5(raw: NumericArray, storedShape: number[]): { data: NumericArray; shape: number[] } {
  const fullOutputShape = storedShape.slice().reverse();
  const outputShape = squeezeShape(fullOutputShape);
  const storedStrides = new Array<number>(storedShape.length);
  let stride = 1;
  for (let axis = storedShape.length - 1; axis >= 0; axis -= 1) {
    storedStrides[axis] = stride;
    stride *= storedShape[axis];
  }
  const Constructor = raw.constructor as new (length: number) => NumericArray;
  const output = new Constructor(raw.length);
  const outputCount = outputShape.reduce((count, size) => count * size, 1);
  for (let outputIndex = 0; outputIndex < outputCount; outputIndex += 1) {
    let remainder = outputIndex;
    let storedIndex = 0;
    for (let outputAxis = fullOutputShape.length - 1; outputAxis >= 0; outputAxis -= 1) {
      const coordinate = remainder % fullOutputShape[outputAxis];
      remainder = Math.floor(remainder / fullOutputShape[outputAxis]);
      const storedAxis = fullOutputShape.length - 1 - outputAxis;
      storedIndex += coordinate * storedStrides[storedAxis];
    }
    output[outputIndex] = raw[storedIndex];
  }
  return { data: output, shape: outputShape };
}

/** Node 环境判定与 loadH5 保持一致：有 window 时一定是浏览器。 */
function isNodeRuntime(): boolean {
  return typeof window === 'undefined'
    && typeof process !== 'undefined'
    && Boolean(process.versions?.node);
}

/**
 * 生成临时 HDF5 文件路径。
 * 浏览器 h5wasm 使用 Emscripten MEMFS，写 `/` 只是内存根目录；
 * 而 `h5wasm/node` 的 FS 是 NODERAWFS，直接映射宿主机真实文件系统，
 * 写 `/` 在非 root 的 CI（如 GitHub Actions ubuntu-latest）会报 Operation not permitted，
 * 因此 Node 下必须落到系统临时目录。
 */
async function createVirtualPath(sequence: number, extension = '.mat'): Promise<string> {
  const fileName = `mat-image-${Date.now()}-${sequence}${extension}`;
  if (!isNodeRuntime()) return `/${fileName}`;
  const osSpecifier = 'node:os';
  const pathSpecifier = 'node:path';
  const [os, path] = await Promise.all([
    import(/* @vite-ignore */ osSpecifier) as Promise<typeof import('node:os')>,
    import(/* @vite-ignore */ pathSpecifier) as Promise<typeof import('node:path')>,
  ]);
  return path.join(os.tmpdir(), fileName);
}

/** 每次懒加载都重新建立临时 HDF5 文件，并在 finally 中关闭与删除。 */
async function withH5File<T>(bytes: Uint8Array, action: (file: H5File) => T, extension = '.mat'): Promise<T> {
  const { h5, FS } = await loadH5();
  const virtualPath = await createVirtualPath(fileSequence += 1, extension);
  FS.writeFile(virtualPath, bytes);
  let file: H5File | undefined;
  try {
    file = new h5.File(virtualPath, 'r');
    return action(file);
  } finally {
    try {
      file?.close();
    } finally {
      try {
        FS.unlink(virtualPath);
      } catch {
        // close() 已释放句柄但删除失败（如目录已被清理）时，不掩盖原始错误。
      }
    }
  }
}

function isH5Group(node: H5Node): node is H5Group {
  return node !== null && 'keys' in node && typeof node.keys === 'function';
}

/** 递归收集普通数值 Dataset；保留完整路径，任何层级均跳过 MATLAB 保留组。 */
function collectVariables(file: H5File, bytes: Uint8Array, matlabLayout = true): MatVariable[] {
  const result: MatVariable[] = [];
  const visit = (group: H5Group, prefix = '') => {
    for (const name of group.keys()) {
      if (matlabLayout && (name === '#refs#' || name === '#subsystem#')) continue;
      const path = prefix ? `${prefix}/${name}` : name;
      const node = group.get(name);
      if (isH5Group(node)) {
        visit(node, path);
        continue;
      }
      if (!node?.shape || !node.dtype) continue;
      let dtype: string;
      try {
        dtype = dtypeName(node.dtype);
      } catch {
        continue; // HDF5 字符串、引用与非数值 compound 不进入图像变量列表。
      }
      const storedShape = node.shape.slice();
      const shape = squeezeShape(matlabLayout ? storedShape.slice().reverse() : storedShape);
      const loader = () => withH5File(bytes, (loadingFile) => {
        const dataset = loadingFile.get(path);
        if (!dataset || isH5Group(dataset)) throw new Error(`HDF5 Dataset ${path} 读取失败`);
        if (matlabLayout) return transposeFromHdf5(dataset.value, storedShape);
        return { data: dataset.value, shape: squeezeShape(storedShape) };
      }, matlabLayout ? '.mat' : '.h5');
      result.push({ name: path, shape, dtype, loader });
    }
  };
  visit(file);
  return result;
}

export async function parseMatV73(input: ArrayBuffer | Uint8Array, name = 'local.mat'): Promise<MatFile> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const variables = await withH5File(bytes, (file) => collectVariables(file, bytes));
  return { name, size: bytes.byteLength, format: 'v7.3', variables };
}

/** Generic HDF5 keeps the on-disk C Row-Major axes; only MATLAB v7.3 reverses them. */
export async function parseHdf5(input: ArrayBuffer | Uint8Array, name = 'local.h5'): Promise<MatFile> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const variables = await withH5File(bytes, (file) => collectVariables(file, bytes, false), '.h5');
  return { name, size: bytes.byteLength, format: 'h5', variables };
}
