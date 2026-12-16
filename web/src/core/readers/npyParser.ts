import { unzipSync } from 'fflate';
import type { MatFile, MatVariable, NumericArray } from '../../types/mat';
import { squeezeShape } from '../dimensionDetector';
import { columnMajorToRowMajor } from '../matV5Parser';
import { MatReadError } from './errors';
import { bytesOf } from './types';

const MAGIC = [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59];
const NATIVE_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

type NumericKind = 'i1' | 'u1' | 'i2' | 'u2' | 'i4' | 'u4' | 'i8' | 'u8'
  | 'f2' | 'f4' | 'f8' | 'c8' | 'c16' | 'b1';

const DTYPE_NAMES: Record<NumericKind, string> = {
  i1: 'int8', u1: 'uint8', i2: 'int16', u2: 'uint16',
  i4: 'int32', u4: 'uint32', i8: 'int64', u8: 'uint64',
  f2: 'float16', f4: 'float32', f8: 'float64',
  c8: 'complex64', c16: 'complex128', b1: 'bool',
};

function itemSize(kind: NumericKind): number {
  if (kind === 'c16') return 16;
  if (kind === 'c8' || kind === 'f8' || kind === 'i8' || kind === 'u8') return 8;
  if (kind === 'f4' || kind === 'i4' || kind === 'u4') return 4;
  if (kind === 'f2' || kind === 'i2' || kind === 'u2') return 2;
  return 1;
}

function createArray(kind: NumericKind, length: number): NumericArray {
  switch (kind) {
    case 'i1': return new Int8Array(length);
    case 'u1': return new Uint8Array(length);
    case 'i2': return new Int16Array(length);
    case 'u2': return new Uint16Array(length);
    case 'i4': return new Int32Array(length);
    case 'u4': return new Uint32Array(length);
    case 'i8': return new BigInt64Array(length);
    case 'u8': return new BigUint64Array(length);
    case 'f2': return new Float32Array(length); // decoded half precision
    case 'f4': return new Float32Array(length);
    case 'f8': return new Float64Array(length);
    case 'c8': return new Float32Array(length);
    case 'c16': return new Float64Array(length);
    case 'b1': return new Uint8Array(length);
  }
}

function float16(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >>> 10) & 0x1f;
  const fraction = bits & 0x03ff;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 0x1f) return fraction ? Number.NaN : sign * Number.POSITIVE_INFINITY;
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

function readNumber(view: DataView, offset: number, kind: NumericKind, littleEndian: boolean): number | bigint {
  switch (kind) {
    case 'i1': return view.getInt8(offset);
    case 'u1': return view.getUint8(offset);
    case 'i2': return view.getInt16(offset, littleEndian);
    case 'u2': return view.getUint16(offset, littleEndian);
    case 'i4': return view.getInt32(offset, littleEndian);
    case 'u4': return view.getUint32(offset, littleEndian);
    case 'i8': return view.getBigInt64(offset, littleEndian);
    case 'u8': return view.getBigUint64(offset, littleEndian);
    case 'f2': return float16(view.getUint16(offset, littleEndian));
    case 'f4': return view.getFloat32(offset, littleEndian);
    case 'f8': return view.getFloat64(offset, littleEndian);
    case 'c8': return view.getFloat32(offset, littleEndian);
    case 'c16': return view.getFloat64(offset, littleEndian);
    case 'b1': return view.getUint8(offset) ? 1 : 0;
  }
}

function setNumber(output: NumericArray, index: number, value: number | bigint): void {
  if (output instanceof BigInt64Array || output instanceof BigUint64Array) {
    output[index] = value as bigint;
  } else {
    (output as Float64Array)[index] = value as number;
  }
}

function checkedElementCount(shape: readonly number[]): number {
  let count = 1;
  for (const size of shape) {
    if (!Number.isSafeInteger(size) || size < 0) throw new MatReadError(`NPY shape 无效：[${shape.join(', ')}]`);
    count *= size;
    if (!Number.isSafeInteger(count)) throw new MatReadError('NPY 数组尺寸过大');
  }
  return count;
}

interface NpyHeader {
  shape: number[];
  fortranOrder: boolean;
  kind: NumericKind;
  littleEndian: boolean;
  dataOffset: number;
}

function parseHeader(bytes: Uint8Array): NpyHeader {
  if (bytes.byteLength === 0) throw new MatReadError('NPY 文件为空');
  if (bytes.byteLength < 10 || !MAGIC.every((byte, index) => bytes[index] === byte)) {
    throw new MatReadError('NPY 文件损坏：魔数或版本头无效');
  }
  const major = bytes[6];
  if (major < 1 || major > 3) throw new MatReadError(`不支持的 NPY 版本：${major}.${bytes[7]}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dataOffset = major === 1 ? 10 : 12;
  if (bytes.byteLength < dataOffset) throw new MatReadError('NPY 文件损坏：版本头或头长度字段不完整');
  const headerLength = major === 1 ? view.getUint16(8, true) : view.getUint32(8, true);
  const dataStart = dataOffset + headerLength;
  if (headerLength === 0 || dataStart > bytes.byteLength) throw new MatReadError('NPY 文件损坏：头长度越界');
  const headerBytes = bytes.subarray(dataOffset, dataStart);
  const text = new TextDecoder(major === 3 ? 'utf-8' : 'latin1').decode(headerBytes);
  const descr = /['"]descr['"]\s*:\s*['"]([^'"]+)['"]/.exec(text)?.[1];
  const order = /['"]fortran_order['"]\s*:\s*(True|False)/.exec(text)?.[1];
  const shapeText = /['"]shape['"]\s*:\s*\(([^)]*)\)/.exec(text)?.[1];
  if (!descr || !order || shapeText === undefined) throw new MatReadError('NPY 文件损坏：缺少 descr、fortran_order 或 shape');
  const compact = descr.replace(/\s/g, '');
  const selected = /^([<>=|])?([iufcb])([0-9]+)$/.exec(compact);
  if (!selected) throw new MatReadError(`不支持的 NPY descr：${descr}`);
  const kind = `${selected[2]}${selected[3]}` as NumericKind;
  if (!(kind in DTYPE_NAMES)) throw new MatReadError(`不支持的 NPY dtype：${descr}`);
  if ((kind === 'c8' || kind === 'c16') && Number(selected[3]) !== (kind === 'c8' ? 8 : 16)) {
    throw new MatReadError(`NPY dtype 字节宽度不一致：${descr}`);
  }
  const byteOrder = selected[1] ?? '|';
  if (byteOrder === '|' && itemSize(kind) > 1) {
    throw new MatReadError(`NPY 多字节 dtype 缺少字节序：${descr}`);
  }
  const shape = shapeText.trim() === '' ? [] : shapeText.split(',').map((part) => part.trim())
    .filter(Boolean).map((part) => {
      if (!/^\d+$/.test(part)) throw new MatReadError(`NPY shape 无效：(${shapeText})`);
      return Number(part);
    });
  return {
    shape,
    fortranOrder: order === 'True',
    kind,
    littleEndian: byteOrder === '>' ? false : byteOrder === '<' ? true : NATIVE_LITTLE_ENDIAN,
    dataOffset: dataStart,
  };
}

/** Parse one .npy payload as a variable; NPZ uses this for every archive member. */
export function parseNpyVariable(input: ArrayBuffer | Uint8Array, variableName = 'array'): MatVariable {
  const bytes = bytesOf(input);
  const header = parseHeader(bytes);
  const count = checkedElementCount(header.shape);
  if (count === 0) throw new MatReadError('NPY 数组为空（元素数为 0）');
  const componentSize = header.kind === 'c8' ? 4 : header.kind === 'c16' ? 8 : itemSize(header.kind);
  const expectedBytes = count * itemSize(header.kind);
  if (!Number.isSafeInteger(expectedBytes) || header.dataOffset + expectedBytes !== bytes.byteLength) {
    throw new MatReadError(`NPY 数据长度不匹配：期望 ${expectedBytes} 字节，实际 ${Math.max(0, bytes.byteLength - header.dataOffset)} 字节`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const complex = header.kind === 'c8' || header.kind === 'c16';
  let data = createArray(header.kind, count);
  let imag = complex ? createArray(header.kind, count) as Float32Array | Float64Array : undefined;
  for (let index = 0; index < count; index += 1) {
    const offset = header.dataOffset + index * itemSize(header.kind);
    setNumber(data, index, readNumber(view, offset, header.kind, header.littleEndian));
    if (imag) {
      setNumber(imag, index, readNumber(view, offset + componentSize, header.kind, header.littleEndian));
    }
  }
  if (header.fortranOrder && header.shape.length > 1) {
    data = columnMajorToRowMajor(data, header.shape);
    if (imag) imag = columnMajorToRowMajor(imag, header.shape);
  }
  return {
    name: variableName,
    data,
    shape: squeezeShape(header.shape),
    dtype: DTYPE_NAMES[header.kind],
    imag,
  };
}

function npyVariableName(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? fileName;
  return base.replace(/\.npy$/i, '') || 'array';
}

export function parseNpy(input: ArrayBuffer | Uint8Array, name = 'local.npy'): MatFile {
  const bytes = bytesOf(input);
  return { name, size: bytes.byteLength, format: 'npy', variables: [parseNpyVariable(bytes, npyVariableName(name))] };
}

export function parseNpz(input: ArrayBuffer | Uint8Array, name = 'local.npz'): MatFile {
  const bytes = bytesOf(input);
  if (bytes.byteLength === 0) throw new MatReadError('NPZ 文件为空');
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch (error) {
    throw new MatReadError(`NPZ/ZIP 解压失败：${error instanceof Error ? error.message : String(error)}`);
  }
  const variables: MatVariable[] = [];
  for (const [entryName, entry] of Object.entries(entries)) {
    if (!entryName.toLowerCase().endsWith('.npy') || entryName.endsWith('/')) continue;
    const variableName = entryName.replace(/\.npy$/i, '');
    variables.push(parseNpyVariable(entry, variableName));
  }
  if (variables.length === 0) throw new MatReadError('NPZ 压缩包中不包含 .npy 数组');
  return { name, size: bytes.byteLength, format: 'npz', variables };
}
