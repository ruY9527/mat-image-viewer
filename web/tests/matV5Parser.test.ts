import { describe, expect, it } from 'vitest';
import { zlibSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { columnMajorToRowMajor, parseMatV5 } from '../src/core/matV5Parser';
import references from './python_reference.json';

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
const MX_SINGLE = 7;
const MX_INT8 = 8;
const MX_UINT8 = 9;
const MX_INT16 = 10;
const MX_UINT16 = 11;
const MX_INT32 = 12;
const MX_UINT32 = 13;
const MX_INT64 = 14;
const MX_UINT64 = 15;

type Scalar = number | bigint;

function concat(...chunks: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

function element(type: number, data: Uint8Array, littleEndian = true, small = false): Uint8Array {
  if (small) {
    if (data.length === 0 || data.length > 4) throw new Error('Invalid small fixture');
    const result = new Uint8Array(8);
    const view = new DataView(result.buffer);
    view.setUint32(0, (data.length << 16) | type, littleEndian);
    result.set(data, 4);
    return result;
  }
  const result = new Uint8Array(8 + ((data.length + 7) & ~7));
  const view = new DataView(result.buffer);
  view.setUint32(0, type, littleEndian);
  view.setUint32(4, data.length, littleEndian);
  result.set(data, 8);
  return result;
}

function numericWidth(type: number): number {
  if (type === MI_INT8 || type === MI_UINT8) return 1;
  if (type === MI_INT16 || type === MI_UINT16) return 2;
  if (type === MI_INT32 || type === MI_UINT32 || type === MI_SINGLE) return 4;
  if (type === MI_DOUBLE || type === MI_INT64 || type === MI_UINT64) return 8;
  throw new Error(`Unknown numeric fixture type ${type}`);
}

function numericElement(type: number, values: readonly Scalar[], littleEndian = true, small = false): Uint8Array {
  const data = new Uint8Array(values.length * numericWidth(type));
  const view = new DataView(data.buffer);
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    const offset = index * numericWidth(type);
    switch (type) {
      case MI_INT8: view.setInt8(offset, Number(value)); break;
      case MI_UINT8: view.setUint8(offset, Number(value)); break;
      case MI_INT16: view.setInt16(offset, Number(value), littleEndian); break;
      case MI_UINT16: view.setUint16(offset, Number(value), littleEndian); break;
      case MI_INT32: view.setInt32(offset, Number(value), littleEndian); break;
      case MI_UINT32: view.setUint32(offset, Number(value), littleEndian); break;
      case MI_SINGLE: view.setFloat32(offset, Number(value), littleEndian); break;
      case MI_DOUBLE: view.setFloat64(offset, Number(value), littleEndian); break;
      case MI_INT64: view.setBigInt64(offset, BigInt(value), littleEndian); break;
      case MI_UINT64: view.setBigUint64(offset, BigInt(value), littleEndian); break;
      default: throw new Error(`Unknown numeric fixture type ${type}`);
    }
  }
  return element(type, data, littleEndian, small);
}

interface MatrixOptions {
  name?: string;
  classId?: number;
  dimensions?: number[];
  realType?: number;
  values?: readonly Scalar[];
  imaginaryType?: number;
  imaginaryValues?: readonly Scalar[];
  littleEndian?: boolean;
  smallName?: boolean;
  smallData?: boolean;
}

function matrix(options: MatrixOptions = {}): Uint8Array {
  const {
    name = 'x',
    classId = MX_DOUBLE,
    dimensions = [1, 1],
    realType = MI_DOUBLE,
    values = [1],
    imaginaryType,
    imaginaryValues,
    littleEndian = true,
    smallName = false,
    smallData = false,
  } = options;
  const flags = new Uint8Array(8);
  new DataView(flags.buffer).setUint32(0, classId | (imaginaryValues ? 0x0800 : 0), littleEndian);
  const parts = [
    element(MI_UINT32, flags, littleEndian),
    numericElement(MI_INT32, dimensions, littleEndian),
    element(MI_INT8, ascii(name), littleEndian, smallName),
    numericElement(realType, values, littleEndian, smallData),
  ];
  if (imaginaryValues) {
    parts.push(numericElement(imaginaryType ?? realType, imaginaryValues, littleEndian));
  }
  return element(MI_MATRIX, concat(...parts), littleEndian);
}

function structMatrix(
  name: string,
  fields: string[],
  children: Uint8Array[],
  dimensions = [1, 1],
): Uint8Array {
  const fieldNameLength = Math.max(...fields.map((field) => field.length)) + 1;
  const fieldNames = new Uint8Array(fieldNameLength * fields.length);
  fields.forEach((field, index) => fieldNames.set(ascii(field), index * fieldNameLength));
  const flags = new Uint8Array(8);
  new DataView(flags.buffer).setUint32(0, MX_STRUCT, true);
  return element(MI_MATRIX, concat(
    element(MI_UINT32, flags),
    numericElement(MI_INT32, dimensions),
    element(MI_INT8, ascii(name)),
    numericElement(MI_INT32, [fieldNameLength], true, true),
    element(MI_INT8, fieldNames),
    ...children,
  ));
}

function cellMatrix(name: string, children: Uint8Array[], dimensions = [1, 1]): Uint8Array {
  const flags = new Uint8Array(8);
  new DataView(flags.buffer).setUint32(0, MX_CELL, true);
  return element(MI_MATRIX, concat(
    element(MI_UINT32, flags),
    numericElement(MI_INT32, dimensions),
    element(MI_INT8, ascii(name)),
    ...children,
  ));
}

function matFile(elements: Uint8Array[], littleEndian = true): Uint8Array {
  const header = new Uint8Array(128);
  header.set(ascii('MATLAB 5.0 MAT-file, Vitest fixture'));
  const view = new DataView(header.buffer);
  view.setUint16(124, 0x0100, littleEndian);
  header.set(ascii(littleEndian ? 'IM' : 'MI'), 126);
  return concat(header, ...elements);
}

function scalar(name: string, value: Scalar, type = MI_DOUBLE, classId = MX_DOUBLE): Uint8Array {
  return matrix({ name, values: [value], realType: type, classId });
}

function valuesOf(data: ArrayLike<number | bigint> | undefined): Scalar[] {
  if (!data) throw new Error('Expected eagerly loaded MAT v5 data');
  return Array.from(data);
}

describe('Python scipy reference samples', () => {
  for (const reference of references.filter((entry) => entry.format === 'v5')) {
    it(`matches every variable and sample in ${reference.file}`, () => {
      const bytes = readFileSync(new URL(`../public/samples/${reference.file}`, import.meta.url));
      const parsed = parseMatV5(bytes, reference.file);
      expect(parsed.format).toBe('v5');
      expect(parsed.name).toBe(reference.file);
      expect(parsed.size).toBe(bytes.byteLength);
      expect(parsed.variables.map((variable) => variable.name)).toEqual(
        reference.variables.map((variable) => variable.name),
      );

      for (const expected of reference.variables) {
        const variable = parsed.variables.find((candidate) => candidate.name === expected.name);
        expect(variable, expected.name).toBeDefined();
        if (!variable) continue;
        expect(variable.shape).toEqual(expected.shape);
        expect(variable.dtype).toBe(expected.dtype);

        let minimum = Infinity;
        let maximum = -Infinity;
        let sum = 0;
        const numbers = Array.from(variable.data!, Number);
        for (const value of numbers) {
          minimum = Math.min(minimum, value);
          maximum = Math.max(maximum, value);
          sum += value;
        }
        const mean = sum / numbers.length;
        const variance = numbers.reduce((total, value) => total + (value - mean) ** 2, 0) / numbers.length;
        expect(minimum).toBeCloseTo(expected.stats.min, 6);
        expect(maximum).toBeCloseTo(expected.stats.max, 6);
        expect(mean).toBeCloseTo(expected.stats.mean, 5);
        expect(Math.sqrt(variance)).toBeCloseTo(expected.stats.std, 5);

        for (const sample of expected.samples) {
          const index = sample.coords.reduce(
            (flat, coordinate, axis) => flat * expected.shape[axis] + coordinate,
            0,
          );
          expect(Number(variable.data![index]), `${expected.name}${JSON.stringify(sample.coords)}`).toBe(sample.value);
        }
      }
    });
  }
});

describe('MAT Level 5 encoding and layout', () => {
  it('converts a 2D Fortran-order matrix to C row-major', () => {
    const parsed = parseMatV5(matFile([matrix({
      classId: MX_INT16,
      realType: MI_INT16,
      dimensions: [2, 3],
      values: [1, 2, 3, 4, 5, 6],
    })]));
    expect(parsed.variables[0].shape).toEqual([2, 3]);
    expect(valuesOf(parsed.variables[0].data)).toEqual([1, 3, 5, 2, 4, 6]);
  });

  it('converts arbitrary 3D coordinates, not just whole axes', () => {
    const parsed = parseMatV5(matFile([matrix({
      dimensions: [2, 2, 2],
      values: [1, 2, 3, 4, 5, 6, 7, 8],
    })]));
    expect(parsed.variables[0].shape).toEqual([2, 2, 2]);
    expect(valuesOf(parsed.variables[0].data)).toEqual([1, 5, 3, 7, 2, 6, 4, 8]);
  });

  it('exposes the layout helper for direct verification', () => {
    const converted = columnMajorToRowMajor(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]), [2, 2, 2]);
    expect(Array.from(converted)).toEqual([1, 5, 3, 7, 2, 6, 4, 8]);
  });

  it('reads Small Data Elements for matrix names and numeric payloads', () => {
    const parsed = parseMatV5(matFile([matrix({
      name: 's',
      classId: MX_INT32,
      realType: MI_INT32,
      values: [42],
      smallName: true,
      smallData: true,
    })]));
    expect(parsed.variables).toHaveLength(1);
    expect(parsed.variables[0].name).toBe('s');
    expect(parsed.variables[0].shape).toEqual([1, 1]);
    expect(valuesOf(parsed.variables[0].data)).toEqual([42]);
  });

  it('inflates miCOMPRESSED elements and recursively parses their matrix', () => {
    const uncompressed = matrix({ dimensions: [2, 2], values: [1, 2, 3, 4] });
    const compressed = element(MI_COMPRESSED, zlibSync(uncompressed));
    const parsed = parseMatV5(matFile([compressed]));
    expect(parsed.variables[0].shape).toEqual([2, 2]);
    expect(valuesOf(parsed.variables[0].data)).toEqual([1, 3, 2, 4]);
  });

  it('reads big-endian headers, tags, dimensions and payloads', () => {
    const parsed = parseMatV5(matFile([matrix({
      classId: MX_UINT16,
      realType: MI_UINT16,
      dimensions: [2, 2],
      values: [1, 2, 3, 4],
      littleEndian: false,
      smallName: true,
    })], false));
    expect(parsed.variables[0].dtype).toBe('uint16');
    expect(valuesOf(parsed.variables[0].data)).toEqual([1, 3, 2, 4]);
  });

  it('retains complex imaginary data in the same row-major layout', () => {
    const parsed = parseMatV5(matFile([matrix({
      dimensions: [2, 2],
      values: [1, 2, 3, 4],
      imaginaryValues: [10, 20, 30, 40],
    })]));
    expect(valuesOf(parsed.variables[0].data)).toEqual([1, 3, 2, 4]);
    expect(Array.from(parsed.variables[0].imag ?? [])).toEqual([10, 30, 20, 40]);
  });
});

describe('numeric classes and recursive containers', () => {
  const cases = [
    { type: MI_DOUBLE, classId: MX_DOUBLE, dtype: 'float64', values: [1.5, -2.5, 3.5, 4.5] },
    { type: MI_SINGLE, classId: MX_SINGLE, dtype: 'float32', values: [1.5, -2.5, 3.5, 4.5] },
    { type: MI_INT8, classId: MX_INT8, dtype: 'int8', values: [-1, 2, -3, 4] },
    { type: MI_UINT8, classId: MX_UINT8, dtype: 'uint8', values: [1, 2, 3, 4] },
    { type: MI_INT16, classId: MX_INT16, dtype: 'int16', values: [-1, 2, -3, 4] },
    { type: MI_UINT16, classId: MX_UINT16, dtype: 'uint16', values: [1, 2, 3, 4] },
    { type: MI_INT32, classId: MX_INT32, dtype: 'int32', values: [-1, 2, -3, 4] },
    { type: MI_UINT32, classId: MX_UINT32, dtype: 'uint32', values: [1, 2, 3, 4] },
    { type: MI_INT64, classId: MX_INT64, dtype: 'int64', values: [-1n, 2n, -3n, 4n] },
    { type: MI_UINT64, classId: MX_UINT64, dtype: 'uint64', values: [1n, 2n, 3n, 4n] },
  ];

  it.each(cases)('decodes $dtype with the expected TypedArray and values', ({ type, classId, dtype, values }) => {
    const parsed = parseMatV5(matFile([matrix({
      classId,
      realType: type,
      dimensions: [2, 2],
      values,
    })]));
    expect(parsed.variables[0].dtype).toBe(dtype);
    expect(valuesOf(parsed.variables[0].data)).toEqual([values[0], values[2], values[1], values[3]]);
  });

  it('flattens struct fields and multi-element struct paths', () => {
    const parsed = parseMatV5(matFile([structMatrix('s', ['a'], [
      scalar('', 10),
      scalar('', 20),
    ], [2, 1])]));
    expect(parsed.variables.map((variable) => variable.name)).toEqual(['s[0]/a', 's[1]/a']);
    expect(parsed.variables.map((variable) => Number(variable.data![0]))).toEqual([10, 20]);
  });

  it('recurses through cells containing numeric matrices and structs', () => {
    const nestedStruct = structMatrix('', ['a'], [scalar('', 7)]);
    const parsed = parseMatV5(matFile([cellMatrix('c', [scalar('', 5), nestedStruct], [2, 1])]));
    expect(parsed.variables.map((variable) => variable.name)).toEqual(['c[0]', 'c[1]/a']);
    expect(parsed.variables.map((variable) => Number(variable.data![0]))).toEqual([5, 7]);
  });

  it('skips char and empty matrices and reports files without numeric variables', () => {
    const char = matrix({ name: 'text', classId: MX_CHAR, realType: MI_UINT16, values: [65] });
    const empty = matrix({ name: 'empty', dimensions: [0, 0], values: [] });
    expect(() => parseMatV5(matFile([char, empty]))).toThrow(/No numeric variables/);

    const withNumeric = parseMatV5(matFile([char, empty, scalar('valid', 3)]));
    expect(withNumeric.variables.map((variable) => variable.name)).toEqual(['valid']);
  });
});

describe('header validation', () => {
  it('rejects short headers, wrong versions and invalid endian markers', () => {
    expect(() => parseMatV5(new Uint8Array(127))).toThrow(/128-byte/);

    const wrongVersion = matFile([scalar('x', 1)]);
    new DataView(wrongVersion.buffer).setUint16(124, 0x0200, true);
    expect(() => parseMatV5(wrongVersion)).toThrow(/unsupported MAT version/);

    const wrongEndian = matFile([scalar('x', 1)]);
    wrongEndian[126] = 0;
    wrongEndian[127] = 0;
    expect(() => parseMatV5(wrongEndian)).toThrow(/endian indicator/);
  });
});
