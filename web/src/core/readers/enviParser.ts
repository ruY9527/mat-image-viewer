import type { MatFile, MatVariable, NumericArray } from '../../types/mat';
import { squeezeShape } from '../dimensionDetector';
import { MatReadError } from './errors';
import { bytesOf } from './types';

type EnviKind = 'u1' | 'i2' | 'i4' | 'f4' | 'f8' | 'c8' | 'u2' | 'u4' | 'i8' | 'u8' | 'c16';

const DATA_TYPES: Record<number, { kind: EnviKind; dtype: string; bytes: number }> = {
  1: { kind: 'u1', dtype: 'uint8', bytes: 1 },
  2: { kind: 'i2', dtype: 'int16', bytes: 2 },
  3: { kind: 'i4', dtype: 'int32', bytes: 4 },
  4: { kind: 'f4', dtype: 'float32', bytes: 4 },
  5: { kind: 'f8', dtype: 'float64', bytes: 8 },
  6: { kind: 'c16', dtype: 'complex128', bytes: 16 },
  9: { kind: 'c8', dtype: 'complex64', bytes: 8 },
  12: { kind: 'u2', dtype: 'uint16', bytes: 2 },
  13: { kind: 'u4', dtype: 'uint32', bytes: 4 },
  14: { kind: 'i8', dtype: 'int64', bytes: 8 },
  15: { kind: 'u8', dtype: 'uint64', bytes: 8 },
};

function parseHeader(text: string): Map<string, string> {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (!lines.some((line) => line.trim().toUpperCase() === 'ENVI')) throw new MatReadError('ENVI 头文件损坏：缺少 ENVI 标识');
  const fields = new Map<string, string>();
  let key = '';
  let value = '';
  let braceDepth = 0;
  const save = () => {
    if (key) fields.set(key, value.trim());
    key = '';
    value = '';
    braceDepth = 0;
  };
  for (const rawLine of lines) {
    const line = rawLine.replace(/;.*/, '').trim();
    if (!line || line.toUpperCase() === 'ENVI') continue;
    if (!key) {
      const match = /^([^=]+)=(.*)$/.exec(line);
      if (!match) continue;
      key = match[1].trim().toLowerCase();
      value = match[2];
    } else {
      value += ` ${line}`;
    }
    braceDepth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
    if (braceDepth <= 0) save();
  }
  if (key) throw new MatReadError(`ENVI 头文件损坏：字段 ${key} 的花括号未闭合`);
  return fields;
}

function requiredInteger(fields: Map<string, string>, key: string): number {
  const raw = fields.get(key);
  const value = raw === undefined ? Number.NaN : Number(raw.trim());
  if (!Number.isSafeInteger(value) || value <= 0) throw new MatReadError(`ENVI 头文件字段 ${key} 必须为正整数，实际为 ${raw ?? '缺失'}`);
  return value;
}

function optionalInteger(fields: Map<string, string>, key: string, fallback: number): number {
  const raw = fields.get(key);
  if (raw === undefined) return fallback;
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < 0) throw new MatReadError(`ENVI 字段 ${key} 无效：${raw}`);
  return value;
}

function createArray(kind: EnviKind, length: number): NumericArray {
  switch (kind) {
    case 'u1': return new Uint8Array(length);
    case 'i2': return new Int16Array(length);
    case 'i4': return new Int32Array(length);
    case 'f4': return new Float32Array(length);
    case 'f8': return new Float64Array(length);
    case 'c8': return new Float32Array(length);
    case 'c16': return new Float64Array(length);
    case 'u2': return new Uint16Array(length);
    case 'u4': return new Uint32Array(length);
    case 'i8': return new BigInt64Array(length);
    case 'u8': return new BigUint64Array(length);
  }
}

function readValue(view: DataView, offset: number, kind: EnviKind, littleEndian: boolean): number | bigint {
  switch (kind) {
    case 'u1': return view.getUint8(offset);
    case 'i2': return view.getInt16(offset, littleEndian);
    case 'i4': return view.getInt32(offset, littleEndian);
    case 'f4': return view.getFloat32(offset, littleEndian);
    case 'f8': return view.getFloat64(offset, littleEndian);
    case 'c8': return view.getFloat32(offset, littleEndian);
    case 'c16': return view.getFloat64(offset, littleEndian);
    case 'u2': return view.getUint16(offset, littleEndian);
    case 'u4': return view.getUint32(offset, littleEndian);
    case 'i8': return view.getBigInt64(offset, littleEndian);
    case 'u8': return view.getBigUint64(offset, littleEndian);
  }
}

function setValue(output: NumericArray, index: number, value: number | bigint): void {
  if (output instanceof BigInt64Array || output instanceof BigUint64Array) output[index] = value as bigint;
  else (output as Float64Array)[index] = value as number;
}

function parseWavelength(raw: string | undefined, bands: number): Float64Array | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/^\{/, '').replace(/\}$/, '').trim();
  if (!cleaned) return undefined;
  const values = cleaned.split(/[\s,]+/).map((part) => Number(part));
  if (values.some((value) => !Number.isFinite(value))) throw new MatReadError('ENVI wavelength 含非数值内容');
  if (values.length !== bands) throw new MatReadError(`ENVI wavelength 数量 ${values.length} 与 bands=${bands} 不一致`);
  return Float64Array.from(values);
}

/** Convert ENVI BSQ/BIL/BIP binary layout to C Row-Major [lines, samples, bands]. */
export function parseEnvi(
  headerInput: ArrayBuffer | Uint8Array,
  dataInput: ArrayBuffer | Uint8Array | undefined,
  name = 'local.hdr',
): MatFile {
  const headerBytes = bytesOf(headerInput);
  if (headerBytes.byteLength === 0) throw new MatReadError('ENVI 头文件为空');
  if (!dataInput) {
    throw new MatReadError('ENVI .hdr 缺少同名二进制数据文件；请同时选择 .raw/.img/.dat 或无后缀文件');
  }
  const dataBytes = bytesOf(dataInput);
  const fields = parseHeader(new TextDecoder().decode(headerBytes));
  const samples = requiredInteger(fields, 'samples');
  const lines = requiredInteger(fields, 'lines');
  const bands = requiredInteger(fields, 'bands');
  const interleave = fields.get('interleave')?.trim().toLowerCase();
  if (!interleave || !['bsq', 'bil', 'bip'].includes(interleave)) {
    throw new MatReadError(`ENVI interleave 仅支持 BSQ/BIL/BIP，实际为 ${interleave ?? '缺失'}`);
  }
  const typeCode = requiredInteger(fields, 'data type');
  const type = DATA_TYPES[typeCode];
  if (!type) throw new MatReadError(`不支持的 ENVI data type=${typeCode}；支持 1/2/3/4/5/6/9/12/13/14/15`);
  const byteOrder = optionalInteger(fields, 'byte order', 0);
  if (byteOrder !== 0 && byteOrder !== 1) throw new MatReadError(`ENVI byte order 仅支持 0（Little）或 1（Big），实际为 ${byteOrder}`);
  const headerOffset = optionalInteger(fields, 'header offset', 0);
  const count = samples * lines * bands;
  if (!Number.isSafeInteger(count)) throw new MatReadError('ENVI 数组尺寸过大');
  if (count === 0 || dataBytes.byteLength === headerOffset) throw new MatReadError('ENVI 二进制数据为空');
  const expectedBytes = count * type.bytes;
  if (!Number.isSafeInteger(expectedBytes) || headerOffset + expectedBytes !== dataBytes.byteLength) {
    throw new MatReadError(`ENVI 数据长度不匹配：期望 ${expectedBytes} 字节，实际 ${Math.max(0, dataBytes.byteLength - headerOffset)} 字节；请检查同名配对与 header offset`);
  }
  const view = new DataView(dataBytes.buffer, dataBytes.byteOffset, dataBytes.byteLength);
  let data = createArray(type.kind, count);
  const complex = type.kind === 'c8' || type.kind === 'c16';
  let imag = complex ? createArray(type.kind, count) as Float32Array | Float64Array : undefined;
  const componentBytes = complex ? type.bytes / 2 : type.bytes;
  for (let line = 0; line < lines; line += 1) {
    for (let sample = 0; sample < samples; sample += 1) {
      for (let band = 0; band < bands; band += 1) {
        const sourceIndex = interleave === 'bsq'
          ? (band * lines + line) * samples + sample
          : interleave === 'bil'
            ? (line * bands + band) * samples + sample
            : (line * samples + sample) * bands + band;
        const sourceOffset = headerOffset + sourceIndex * type.bytes;
        const targetIndex = (line * samples + sample) * bands + band;
        setValue(data, targetIndex, readValue(view, sourceOffset, type.kind, byteOrder === 0));
        if (imag) setValue(imag, targetIndex, readValue(view, sourceOffset + componentBytes, type.kind, byteOrder === 0));
      }
    }
  }
  const variables: MatVariable[] = [{
    name: 'image',
    data,
    imag,
    shape: squeezeShape([lines, samples, bands]),
    dtype: type.dtype,
  }];
  const wavelength = parseWavelength(fields.get('wavelength'), bands);
  if (wavelength) variables.push({ name: 'wavelength', data: wavelength, shape: [bands], dtype: 'float64' });
  return { name, size: headerBytes.byteLength + dataBytes.byteLength, format: 'envi', variables };
}
