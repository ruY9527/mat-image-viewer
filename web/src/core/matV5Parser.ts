import { unzlibSync } from 'fflate';
import type { MatFile, MatVariable, NumericArray } from '../types/mat';

const HEADER_SIZE = 128;
const MI_INT8 = 1;
const MI_UINT8 = 2;
const MI_INT16 = 3;
const MI_UINT16 = 4;
const MI_INT32 = 5;
const MI_UINT32 = 6;
const MI_SINGLE = 7;
const MI_DOUBLE = 9;
const MI_INT64 = 12;
const MI_UINT64 = 13;
const MI_MATRIX = 14;
const MI_COMPRESSED = 15;

const MX_CELL = 1;
const MX_STRUCT = 2;
const MX_CHAR = 4;
const MX_DOUBLE = 6;
const MX_UINT64 = 15;

const FLAG_LOGICAL = 0x0200;
const FLAG_COMPLEX = 0x0800;

interface Source {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  readonly littleEndian: boolean;
}

interface Element {
  readonly type: number;
  readonly dataOffset: number;
  readonly byteLength: number;
  readonly nextOffset: number;
}

function align8(value: number): number {
  return (value + 7) & ~7;
}

function makeSource(bytes: Uint8Array, littleEndian: boolean): Source {
  return {
    bytes,
    view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    littleEndian,
  };
}

function readElement(source: Source, offset: number, end: number): Element {
  if (offset < 0 || offset + 8 > end) {
    throw new Error(`Truncated MAT data element tag at byte ${offset}`);
  }

  const tag = source.view.getUint32(offset, source.littleEndian);
  const smallLength = tag >>> 16;
  if (smallLength !== 0) {
    const byteLength = smallLength;
    if (byteLength > 4) {
      throw new Error(`Invalid Small Data Element length ${byteLength} at byte ${offset}`);
    }
    return {
      type: tag & 0xffff,
      dataOffset: offset + 4,
      byteLength,
      nextOffset: offset + 8,
    };
  }

  const byteLength = source.view.getUint32(offset + 4, source.littleEndian);
  const dataOffset = offset + 8;
  const dataEnd = dataOffset + byteLength;
  if (!Number.isSafeInteger(dataEnd) || dataEnd > end) {
    throw new Error(`MAT data element at byte ${offset} exceeds its containing buffer`);
  }
  return {
    type: tag,
    dataOffset,
    byteLength,
    nextOffset: dataOffset + align8(byteLength),
  };
}

function readElements(source: Source, start: number, end: number): Element[] {
  const elements: Element[] = [];
  let offset = start;
  while (offset < end) {
    if (end - offset < 8) {
      for (let index = offset; index < end; index += 1) {
        if (source.bytes[index] !== 0) {
          throw new Error(`Non-zero trailing MAT data at byte ${offset}`);
        }
      }
      break;
    }
    const element = readElement(source, offset, end);
    elements.push(element);
    if (element.nextOffset <= offset) {
      throw new Error(`Invalid MAT data element size at byte ${offset}`);
    }
    offset = element.nextOffset;
  }
  return elements;
}

function elementBytes(source: Source, element: Element): Uint8Array {
  return source.bytes.subarray(element.dataOffset, element.dataOffset + element.byteLength);
}

function decodeName(source: Source, element: Element): string {
  const bytes = elementBytes(source, element);
  let length = 0;
  while (length < bytes.length && bytes[length] !== 0) length += 1;

  // MATLAB array and field names are ASCII in Level 5 files. Decode the
  // printable UTF-8 subset as well without depending on Node or DOM APIs.
  let result = '';
  for (let index = 0; index < length; index += 1) {
    const first = bytes[index];
    if (first < 0x80) {
      result += String.fromCharCode(first);
      continue;
    }
    const extra = first >= 0xf0 ? 3 : first >= 0xe0 ? 2 : first >= 0xc2 ? 1 : 0;
    if (extra === 0 || index + extra >= length) {
      result += '\ufffd';
      continue;
    }
    let codePoint = first & (0x7f >> (extra + 1));
    let valid = true;
    for (let part = 1; part <= extra; part += 1) {
      const next = bytes[index + part];
      if ((next & 0xc0) !== 0x80) {
        valid = false;
        break;
      }
      codePoint = (codePoint << 6) | (next & 0x3f);
    }
    if (!valid || codePoint > 0x10ffff) {
      result += '\ufffd';
      continue;
    }
    result += String.fromCodePoint(codePoint);
    index += extra;
  }
  return result;
}

function numericArrayLength(type: number, byteLength: number): number {
  const width = type === MI_INT8 || type === MI_UINT8
    ? 1
    : type === MI_INT16 || type === MI_UINT16
      ? 2
      : type === MI_INT32 || type === MI_UINT32 || type === MI_SINGLE
        ? 4
        : type === MI_DOUBLE || type === MI_INT64 || type === MI_UINT64
          ? 8
          : 0;
  if (width === 0) throw new Error(`Unsupported numeric MAT data type mi${type}`);
  if (byteLength % width !== 0) {
    throw new Error(`Numeric MAT element has ${byteLength} bytes, not a multiple of ${width}`);
  }
  return byteLength / width;
}

function readNumeric(source: Source, element: Element): NumericArray {
  const { view, littleEndian } = source;
  const { type, dataOffset, byteLength } = element;
  const length = numericArrayLength(type, byteLength);

  switch (type) {
    case MI_INT8: {
      const result = new Int8Array(length);
      for (let index = 0; index < length; index += 1) result[index] = view.getInt8(dataOffset + index);
      return result;
    }
    case MI_UINT8: {
      const result = new Uint8Array(length);
      for (let index = 0; index < length; index += 1) result[index] = view.getUint8(dataOffset + index);
      return result;
    }
    case MI_INT16: {
      const result = new Int16Array(length);
      for (let index = 0; index < length; index += 1) result[index] = view.getInt16(dataOffset + index * 2, littleEndian);
      return result;
    }
    case MI_UINT16: {
      const result = new Uint16Array(length);
      for (let index = 0; index < length; index += 1) result[index] = view.getUint16(dataOffset + index * 2, littleEndian);
      return result;
    }
    case MI_INT32: {
      const result = new Int32Array(length);
      for (let index = 0; index < length; index += 1) result[index] = view.getInt32(dataOffset + index * 4, littleEndian);
      return result;
    }
    case MI_UINT32: {
      const result = new Uint32Array(length);
      for (let index = 0; index < length; index += 1) result[index] = view.getUint32(dataOffset + index * 4, littleEndian);
      return result;
    }
    case MI_SINGLE: {
      const result = new Float32Array(length);
      for (let index = 0; index < length; index += 1) result[index] = view.getFloat32(dataOffset + index * 4, littleEndian);
      return result;
    }
    case MI_DOUBLE: {
      const result = new Float64Array(length);
      for (let index = 0; index < length; index += 1) result[index] = view.getFloat64(dataOffset + index * 8, littleEndian);
      return result;
    }
    case MI_INT64: {
      const result = new BigInt64Array(length);
      for (let index = 0; index < length; index += 1) result[index] = view.getBigInt64(dataOffset + index * 8, littleEndian);
      return result;
    }
    case MI_UINT64: {
      const result = new BigUint64Array(length);
      for (let index = 0; index < length; index += 1) result[index] = view.getBigUint64(dataOffset + index * 8, littleEndian);
      return result;
    }
    default:
      throw new Error(`Unsupported numeric MAT data type mi${type}`);
  }
}

function countElements(shape: readonly number[]): number {
  let count = 1;
  for (const size of shape) {
    if (!Number.isSafeInteger(size) || size < 0) throw new Error(`Invalid MAT dimension ${size}`);
    count *= size;
    if (!Number.isSafeInteger(count)) throw new Error('MAT array is too large to index safely');
  }
  return count;
}

/** Convert MATLAB's linear column-major storage to C row-major coordinates. */
export function columnMajorToRowMajor<T extends NumericArray>(source: T, shape: readonly number[]): T {
  const count = countElements(shape);
  if (source.length !== count) {
    throw new Error(`MAT data length ${source.length} does not match shape [${shape.join(', ')}] (${count})`);
  }
  const result = source.slice() as T;
  if (count < 2 || shape.length < 2) return result;

  const coordinates = new Array<number>(shape.length).fill(0);
  for (let sourceIndex = 0; sourceIndex < count; sourceIndex += 1) {
    let targetIndex = 0;
    for (let dimension = 0; dimension < shape.length; dimension += 1) {
      targetIndex = targetIndex * shape[dimension] + coordinates[dimension];
    }
    result[targetIndex] = source[sourceIndex];

    for (let dimension = 0; dimension < shape.length; dimension += 1) {
      coordinates[dimension] += 1;
      if (coordinates[dimension] < shape[dimension]) break;
      coordinates[dimension] = 0;
    }
  }
  return result;
}

function squeezedShape(shape: readonly number[]): number[] {
  const squeezed = shape.filter((size) => size !== 1);
  if (squeezed.length >= 2) return squeezed;
  if (squeezed.length === 1) return [1, squeezed[0]];
  return [1, 1];
}

function dtypeOf(data: NumericArray): string {
  if (data instanceof Float32Array) return 'float32';
  if (data instanceof Float64Array) return 'float64';
  if (data instanceof Int8Array) return 'int8';
  if (data instanceof Uint8Array) return 'uint8';
  if (data instanceof Int16Array) return 'int16';
  if (data instanceof Uint16Array) return 'uint16';
  if (data instanceof Int32Array) return 'int32';
  if (data instanceof Uint32Array) return 'uint32';
  if (data instanceof BigInt64Array) return 'int64';
  if (data instanceof BigUint64Array) return 'uint64';
  return 'uint8';
}

function isNumericClass(classId: number): boolean {
  return classId >= MX_DOUBLE && classId <= MX_UINT64;
}

function parseMatrix(
  source: Source,
  element: Element,
  variables: MatVariable[],
  fallbackName?: string,
): void {
  const end = element.dataOffset + element.byteLength;
  const parts = readElements(source, element.dataOffset, end);
  if (parts.length < 3) throw new Error('MAT matrix is missing flags, dimensions, or name');

  const flags = source.view.getUint32(parts[0].dataOffset, source.littleEndian);
  const classId = flags & 0xff;
  const logical = (flags & FLAG_LOGICAL) !== 0;
  const complex = (flags & FLAG_COMPLEX) !== 0;
  const dimensions = Array.from(readNumeric(source, parts[1]), Number);
  const count = countElements(dimensions);
  const matrixName = decodeName(source, parts[2]);
  const path = fallbackName ?? matrixName;

  if (classId === MX_STRUCT) {
    if (parts.length < 5) return;
    const fieldNameLengthValues = readNumeric(source, parts[3]);
    const fieldNameLength = Number(fieldNameLengthValues[0]);
    if (!Number.isSafeInteger(fieldNameLength) || fieldNameLength <= 0) {
      throw new Error(`Invalid struct field name length in ${path || '<unnamed>'}`);
    }
    const fieldBytes = elementBytes(source, parts[4]);
    if (fieldBytes.length % fieldNameLength !== 0) {
      throw new Error(`Invalid struct field name table in ${path || '<unnamed>'}`);
    }
    const fields: string[] = [];
    for (let offset = 0; offset < fieldBytes.length; offset += fieldNameLength) {
      fields.push(decodeName(source, {
        type: MI_INT8,
        dataOffset: parts[4].dataOffset + offset,
        byteLength: fieldNameLength,
        nextOffset: parts[4].dataOffset + offset + fieldNameLength,
      }));
    }
    const children = parts.slice(5);
    const expected = count * fields.length;
    if (children.length !== expected) {
      throw new Error(`Struct ${path || '<unnamed>'} has ${children.length} values; expected ${expected}`);
    }
    for (let index = 0; index < children.length; index += 1) {
      const structIndex = Math.floor(index / fields.length);
      const field = fields[index % fields.length];
      const base = count === 1 ? path : `${path}[${structIndex}]`;
      if (children[index].type === MI_MATRIX) {
        parseMatrix(source, children[index], variables, `${base}/${field}`);
      }
    }
    return;
  }

  if (classId === MX_CELL) {
    const children = parts.slice(3);
    if (children.length !== count) {
      throw new Error(`Cell ${path || '<unnamed>'} has ${children.length} values; expected ${count}`);
    }
    for (let index = 0; index < children.length; index += 1) {
      if (children[index].type === MI_MATRIX) {
        parseMatrix(source, children[index], variables, `${path}[${index}]`);
      }
    }
    return;
  }

  if (classId === MX_CHAR || logical || !isNumericClass(classId) || count === 0 || parts.length < 4) return;
  const realElement = parts[3];
  if (realElement.byteLength === 0) return;
  const stored = readNumeric(source, realElement);
  if (stored.length !== count) {
    throw new Error(`Matrix ${path || '<unnamed>'} has ${stored.length} values; expected ${count}`);
  }
  const data = columnMajorToRowMajor(stored, dimensions);

  let imag: Float32Array | Float64Array | undefined;
  if (complex) {
    if (parts.length < 5) throw new Error(`Complex matrix ${path || '<unnamed>'} is missing imaginary data`);
    const imaginary = columnMajorToRowMajor(readNumeric(source, parts[4]), dimensions);
    if (imaginary instanceof Float32Array || imaginary instanceof Float64Array) {
      imag = imaginary;
    } else {
      imag = new Float64Array(imaginary.length);
      for (let index = 0; index < imaginary.length; index += 1) imag[index] = Number(imaginary[index]);
    }
  }

  variables.push({
    name: path || '<unnamed>',
    data,
    shape: squeezedShape(dimensions),
    dtype: dtypeOf(data),
    ...(imag ? { imag } : {}),
  });
}

function parseElements(source: Source, start: number, end: number, variables: MatVariable[]): void {
  for (const element of readElements(source, start, end)) {
    if (element.type === MI_MATRIX) {
      parseMatrix(source, element, variables);
    } else if (element.type === MI_COMPRESSED) {
      const inflated = unzlibSync(elementBytes(source, element));
      const nested = makeSource(inflated, source.littleEndian);
      parseElements(nested, 0, inflated.byteLength, variables);
    }
  }
}

/** Parse a MATLAB Level 5 file into numeric, C row-major variables. */
export function parseMatV5(input: ArrayBuffer | Uint8Array, name = 'local.mat'): MatFile {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < HEADER_SIZE) {
    throw new Error(`${name} is too short to contain a 128-byte MAT Level 5 header`);
  }

  const littleEndian = bytes[126] === 0x49 && bytes[127] === 0x4d;
  const bigEndian = bytes[126] === 0x4d && bytes[127] === 0x49;
  if (!littleEndian && !bigEndian) {
    throw new Error(`${name} has an invalid MAT endian indicator; expected IM or MI`);
  }
  const source = makeSource(bytes, littleEndian);
  const version = source.view.getUint16(124, littleEndian);
  if (version !== 0x0100) {
    throw new Error(`${name} has unsupported MAT version 0x${version.toString(16).padStart(4, '0')}; expected 0x0100`);
  }

  const variables: MatVariable[] = [];
  parseElements(source, HEADER_SIZE, bytes.byteLength, variables);
  if (variables.length === 0) throw new Error(`No numeric variables found in ${name}`);
  return { name, size: bytes.byteLength, format: 'v5', variables };
}
