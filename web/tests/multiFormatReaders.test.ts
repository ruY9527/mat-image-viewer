import { readFile } from 'node:fs/promises';
import { deflateSync, zipSync, zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { parseEnvi } from '../src/core/readers/enviParser';
import { MatReadError } from '../src/core/readers/errors';
import { parseNpy, parseNpz } from '../src/core/readers/npyParser';
import { parseTiff } from '../src/core/readers/tiffParser';
import { ensureVariableLoaded, readDataFile } from '../src/core/matReader';
import { readerRegistry } from '../src/core/readers/registry';
import { filterSupportedFiles, selectLocalFiles } from '../src/utils/fileSelection';

function concat(...parts: Uint8Array[]): Uint8Array {
  const output = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function makeNpy(
  descr: string,
  shape: number[],
  payload: Uint8Array,
  fortranOrder = false,
  version: 1 | 2 | 3 = 1,
): Uint8Array {
  const shapeText = shape.length === 1 ? `${shape[0]},` : shape.join(', ');
  const dictionary = `{'descr': '${descr}', 'fortran_order': ${fortranOrder ? 'True' : 'False'}, 'shape': (${shapeText}), }`;
  const prefixLength = version === 1 ? 10 : 12;
  const padding = (64 - ((prefixLength + new TextEncoder().encode(dictionary).length + 1) % 64)) % 64;
  const header = new TextEncoder().encode(dictionary + ' '.repeat(padding) + '\n');
  const prefix = new Uint8Array(prefixLength);
  prefix.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, version, 0]);
  const view = new DataView(prefix.buffer);
  if (version === 1) view.setUint16(8, header.length, true);
  else view.setUint32(8, header.length, true);
  return concat(prefix, header, payload);
}

function numericPayload(descr: string, values: readonly (number | bigint)[], littleEndian = true): Uint8Array {
  const kind = descr.replace(/^[<>=|]/, '');
  const componentBytes = kind === 'c16' || /[ifu]8$|f8$/.test(kind) ? 8
    : kind === 'c8' || /[ifu]4$|f4$/.test(kind) ? 4
      : /[iu]2$|f2$/.test(descr) ? 2 : 1;
  const output = new Uint8Array(values.length * componentBytes);
  const view = new DataView(output.buffer);
  values.forEach((value, index) => {
    const offset = index * componentBytes;
    if (kind === 'i8') view.setBigInt64(offset, BigInt(value), littleEndian);
    else if (kind === 'u8') view.setBigUint64(offset, BigInt(value), littleEndian);
    else if (kind === 'f8' || kind === 'c16') view.setFloat64(offset, Number(value), littleEndian);
    else if (kind === 'f4' || kind === 'c8') view.setFloat32(offset, Number(value), littleEndian);
    else if (kind === 'i4') view.setInt32(offset, Number(value), littleEndian);
    else if (kind === 'u4') view.setUint32(offset, Number(value), littleEndian);
    else if (kind === 'i2') view.setInt16(offset, Number(value), littleEndian);
    else if (kind === 'u2') view.setUint16(offset, Number(value), littleEndian);
    else if (kind === 'i1') view.setInt8(offset, Number(value));
    else view.setUint8(offset, Number(value));
  });
  return output;
}

function valuesOf(data: unknown): unknown[] {
  return Array.from(data as ArrayLike<number | bigint>);
}

describe('NPY / NPZ reader', () => {
  it('reads v1 little-endian float32 C-order data through the registry', async () => {
    const bytes = makeNpy('<f4', [2, 3], numericPayload('<f4', [1, 2, 3, 4, 5, 6]));
    const file = await readDataFile({ name: 'cube.NPY', data: bytes });
    expect(file.format).toBe('npy');
    expect(file.variables[0]).toMatchObject({ name: 'cube', shape: [2, 3], dtype: 'float32' });
    expect(valuesOf(file.variables[0].data)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('reads v2 big-endian int16 and converts Fortran order to C RowMajor', () => {
    const file = parseNpy(makeNpy('>i2', [2, 3], numericPayload('>i2', [1, 4, 2, 5, 3, 6], false), true, 2), 'f.npy');
    expect(file.variables[0].shape).toEqual([2, 3]);
    expect(valuesOf(file.variables[0].data)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('reads v3 bool and decodes float16 into Float32 values', () => {
    const bool = parseNpy(makeNpy('|b1', [1, 3], Uint8Array.from([1, 0, 2]), false, 3)).variables[0];
    expect(bool).toMatchObject({ shape: [3], dtype: 'bool' });
    expect(valuesOf(bool.data)).toEqual([1, 0, 1]);
    const half = parseNpy(makeNpy('<f2', [3], numericPayload('<u2', [0x3c00, 0xc000, 0x7e00]))).variables[0];
    expect(half.dtype).toBe('float16');
    expect(half.data).toBeInstanceOf(Float32Array);
    expect(half.data?.[0]).toBe(1);
    expect(half.data?.[1]).toBe(-2);
    expect(Number.isNaN(Number(half.data?.[2]))).toBe(true);
  });

  it('covers integer widths, float64 and complex real/imaginary arrays', () => {
    const cases = [
      ['|i1', [-2, 3], [-2, 3], 'int8'],
      ['|u1', [2, 255], [2, 255], 'uint8'],
      ['<u2', [2, 65535], [2, 65535], 'uint16'],
      ['<i4', [-2, 100000], [-2, 100000], 'int32'],
      ['<u4', [2, 4000000000], [2, 4000000000], 'uint32'],
      ['<i8', [-2n, 9007199254740993n], [-2n, 9007199254740993n], 'int64'],
      ['<u8', [2n, 9007199254740993n], [2n, 9007199254740993n], 'uint64'],
      ['<f8', [Math.PI, -2.5], [Math.PI, -2.5], 'float64'],
    ] as const;
    for (const [descr, input, expected, dtype] of cases) {
      const variable = parseNpy(makeNpy(descr, [2], numericPayload(descr, input))).variables[0];
      expect(variable.dtype).toBe(dtype);
      expect(valuesOf(variable.data)).toEqual(expected);
    }
    for (const [descr, Constructor, dtype] of [['<c8', Float32Array, 'complex64'], ['<c16', Float64Array, 'complex128']] as const) {
      const variable = parseNpy(makeNpy(descr, [2], numericPayload(descr, [1, 2, -3, 4]))).variables[0];
      expect(variable.dtype).toBe(dtype);
      expect(variable.data).toBeInstanceOf(Constructor);
      expect(valuesOf(variable.data)).toEqual([1, -3]);
      expect(valuesOf(variable.imag)).toEqual([2, 4]);
    }
  });

  it('reports empty, corrupt, zero-sized and unsupported arrays clearly', () => {
    expect(() => parseNpy(new Uint8Array())).toThrow('NPY 文件为空');
    expect(() => parseNpy(Uint8Array.from([1, 2, 3]))).toThrow('魔数');
    expect(() => parseNpy(makeNpy('|S4', [1], Uint8Array.from([65, 0, 0, 0])))).toThrow('不支持的 NPY');
    expect(() => parseNpy(makeNpy('|u1', [0, 2], new Uint8Array()))).toThrow('元素数为 0');
    const truncated = makeNpy('|u1', [2], Uint8Array.from([1]));
    expect(() => parseNpy(truncated)).toThrow('数据长度不匹配');
    const shortV2 = new Uint8Array(10);
    shortV2.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 2, 0]);
    expect(() => parseNpy(shortV2)).toThrow('头长度字段不完整');
    expect(() => parseNpy(makeNpy('|c8', [1], numericPayload('<c8', [1, 2])))).toThrow('缺少字节序');
  });

  it('expands every NPZ member without the .npy suffix', () => {
    const archive = zipSync({
      'alpha.npy': makeNpy('|u1', [2], Uint8Array.from([3, 4])),
      'nested/beta.npy': makeNpy('<i2', [1], numericPayload('<i2', [-9])),
      'notes.txt': new TextEncoder().encode('ignored'),
    });
    const file = parseNpz(archive, 'bundle.npz');
    expect(file.format).toBe('npz');
    expect(file.variables.map((variable) => variable.name)).toEqual(['alpha', 'nested/beta']);
    expect(valuesOf(file.variables[0].data)).toEqual([3, 4]);
    expect(() => parseNpz(new Uint8Array([1, 2, 3]))).toThrow(MatReadError);
  });
});

interface FixturePage {
  width: number;
  height: number;
  samples: number;
  bits: number;
  sampleFormat: number;
  compression?: number;
  data: Uint8Array;
}

interface FixtureTag { tag: number; type: number; values: number[] }

/** Independent classic-TIFF fixture writer with IFD chains and external tag values. */
function makeTiff(pages: FixturePage[], littleEndian = true): Uint8Array {
  const states: FixtureTag[][] = pages.map((page) => [
    { tag: 256, type: 4, values: [page.width] },
    { tag: 257, type: 4, values: [page.height] },
    { tag: 258, type: 3, values: Array(page.samples).fill(page.bits) },
    { tag: 259, type: 3, values: [page.compression ?? 1] },
    { tag: 262, type: 3, values: [page.samples >= 3 ? 2 : 1] },
    { tag: 273, type: 4, values: [0] },
    { tag: 277, type: 3, values: [page.samples] },
    { tag: 278, type: 4, values: [page.height] },
    { tag: 279, type: 4, values: [page.data.length] },
    { tag: 284, type: 3, values: [1] },
    { tag: 339, type: 3, values: Array(page.samples).fill(page.sampleFormat) },
  ].sort((a, b) => a.tag - b.tag));
  const ifdOffsets: number[] = [];
  let cursor = 8;
  for (const tags of states) {
    ifdOffsets.push(cursor);
    cursor += 2 + tags.length * 12 + 4;
  }
  const external = new Map<string, { offset: number; values: number[]; type: number }>();
  states.forEach((tags, page) => {
    for (const entry of tags) {
      const typeSize = entry.type === 3 ? 2 : 4;
      if (entry.values.length * typeSize <= 4) continue;
      external.set(`${page}:${entry.tag}`, { offset: cursor, values: entry.values, type: entry.type });
      cursor += entry.values.length * typeSize;
      if (cursor % 2) cursor += 1;
    }
  });
  const pixelOffsets = pages.map((page) => {
    const offset = cursor;
    cursor += page.data.length;
    if (cursor % 2) cursor += 1;
    return offset;
  });
  const output = new Uint8Array(cursor);
  const view = new DataView(output.buffer);
  output[0] = littleEndian ? 0x49 : 0x4d;
  output[1] = littleEndian ? 0x49 : 0x4d;
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, ifdOffsets[0], littleEndian);
  const writeValues = (offset: number, type: number, values: number[]) => values.forEach((value, index) => {
    if (type === 3) view.setUint16(offset + index * 2, value, littleEndian);
    else view.setUint32(offset + index * 4, value, littleEndian);
  });
  states.forEach((tags, page) => {
    const ifd = ifdOffsets[page];
    view.setUint16(ifd, tags.length, littleEndian);
    tags.forEach((entry, index) => {
      const position = ifd + 2 + index * 12;
      const values = entry.tag === 273 ? [pixelOffsets[page]] : entry.values;
      view.setUint16(position, entry.tag, littleEndian);
      view.setUint16(position + 2, entry.type, littleEndian);
      view.setUint32(position + 4, values.length, littleEndian);
      const externalValue = external.get(`${page}:${entry.tag}`);
      if (externalValue) view.setUint32(position + 8, externalValue.offset, littleEndian);
      else writeValues(position + 8, entry.type, values);
    });
    view.setUint32(ifd + 2 + tags.length * 12, ifdOffsets[page + 1] ?? 0, littleEndian);
  });
  for (const [key, entry] of external) {
    if (Number(key.split(':')[1]) === 273) continue;
    writeValues(entry.offset, entry.type, entry.values);
  }
  pages.forEach((page, index) => output.set(page.data, pixelOffsets[index]));
  return output;
}

function packBitsLiteral(data: Uint8Array): Uint8Array {
  const output: number[] = [];
  for (let offset = 0; offset < data.length; offset += 128) {
    const chunk = data.subarray(offset, Math.min(offset + 128, data.length));
    output.push(chunk.length - 1, ...chunk);
  }
  return Uint8Array.from(output);
}

function page(width: number, height: number, bits: number, sampleFormat: number, data: Uint8Array, samples = 1, compression = 1): FixturePage {
  return { width, height, bits, sampleFormat, data, samples, compression };
}

describe('classic TIFF reader', () => {
  it('reads little-endian uncompressed uint8', () => {
    const file = parseTiff(makeTiff([page(3, 2, 8, 1, Uint8Array.from([1, 2, 3, 4, 5, 6]))]));
    expect(file.variables[0]).toMatchObject({ shape: [2, 3], dtype: 'uint8' });
    expect(valuesOf(file.variables[0].data)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('reads big-endian Deflate uint16 and PackBits int16', () => {
    const uint16 = numericPayload('>u2', [1, 256, 4096, 65535], false);
    const deflated = parseTiff(makeTiff([page(2, 2, 16, 1, zlibSync(uint16), 1, 8)], false));
    expect(valuesOf(deflated.variables[0].data)).toEqual([1, 256, 4096, 65535]);
    const rawDeflate = parseTiff(makeTiff([page(2, 2, 16, 1, deflateSync(uint16), 1, 32946)], false));
    expect(valuesOf(rawDeflate.variables[0].data)).toEqual([1, 256, 4096, 65535]);
    const int16 = numericPayload('<i2', [-2, 0, 2, 32767]);
    const packed = parseTiff(makeTiff([page(2, 2, 16, 2, packBitsLiteral(int16), 1, 32773)]));
    expect(packed.variables[0].dtype).toBe('int16');
    expect(valuesOf(packed.variables[0].data)).toEqual([-2, 0, 2, 32767]);
    const repeated = parseTiff(makeTiff([page(3, 1, 8, 1, Uint8Array.from([255, 42, 0, 7]), 1, 32773)]));
    expect(valuesOf(repeated.variables[0].data)).toEqual([42, 42, 7]);
  });

  it('reads float32/float64 and stacks equal RGB pages as page,height,width,channel', () => {
    const single = parseTiff(makeTiff([page(2, 2, 64, 3, numericPayload('<f8', [1.5, -2, 3, 4]))]));
    expect(single.variables[0].dtype).toBe('float64');
    expect(valuesOf(single.variables[0].data)).toEqual([1.5, -2, 3, 4]);
    const pages = [1, 2].map((offset) => page(2, 2, 32, 3,
      numericPayload('<f4', Array.from({ length: 12 }, (_, index) => index + offset)), 3));
    const multi = parseTiff(makeTiff(pages));
    expect(multi.variables[0].shape).toEqual([2, 2, 2, 3]);
    expect(multi.variables[0].data?.length).toBe(24);
    expect(valuesOf(multi.variables[0].data).slice(0, 4)).toEqual([1, 2, 3, 4]);
  });

  it('rejects unsupported compression with a desktop-version action', () => {
    const file = makeTiff([page(1, 1, 8, 1, Uint8Array.from([1]), 1, 5)]);
    expect(() => parseTiff(file)).toThrow('桌面版');
    expect(() => parseTiff(new Uint8Array())).toThrow('TIFF 文件为空');
  });
});

function enviHeader(interleave: string, extra = ''): Uint8Array {
  return new TextEncoder().encode(`ENVI\nsamples = 3\nlines = 2\nbands = 2\ndata type = 4\ninterleave = ${interleave}\nbyte order = 0\n${extra}`);
}

describe('ENVI reader', () => {
  it.each(['bsq', 'bil', 'bip'] as const)('normalizes %s to line,sample,band RowMajor', (interleave) => {
    const source = interleave === 'bsq' ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
      : interleave === 'bil' ? [1, 2, 3, 7, 8, 9, 4, 5, 6, 10, 11, 12]
        : [1, 7, 2, 8, 3, 9, 4, 10, 5, 11, 6, 12];
    const file = parseEnvi(enviHeader(interleave, 'wavelength = {400,\n 500}\n'), numericPayload('<f4', source));
    expect(file.format).toBe('envi');
    expect(file.variables[0].shape).toEqual([2, 3, 2]);
    expect(valuesOf(file.variables[0].data)).toEqual([1, 7, 2, 8, 3, 9, 4, 10, 5, 11, 6, 12]);
    expect(valuesOf(file.variables[1].data)).toEqual([400, 500]);
    expect(file.variables[1].shape).toEqual([2]);
  });

  it('honors header offset, big-endian samples and complex components', () => {
    const header = new TextEncoder().encode('ENVI\nsamples=2\nlines=1\nbands=1\ndata type=9\ninterleave=bsq\nbyte order=1\nheader offset=2');
    const raw = concat(Uint8Array.from([9, 9]), numericPayload('>c8', [1, 2, -3, 4], false));
    const variable = parseEnvi(header, raw).variables[0];
    expect(variable.dtype).toBe('complex64');
    expect(valuesOf(variable.data)).toEqual([1, -3]);
    expect(valuesOf(variable.imag)).toEqual([2, 4]);
  });

  it('returns actionable pairing and length errors', () => {
    expect(() => parseEnvi(enviHeader('bsq'), undefined)).toThrow('同时选择');
    expect(() => parseEnvi(enviHeader('bsq'), Uint8Array.from([1, 2]))).toThrow('数据长度不匹配');
  });
});

describe('registry, generic HDF5 and ENVI selection', () => {
  it('keeps generic HDF5 axes unchanged while MAT v7.3 retains MATLAB reversal', async () => {
    const bytes = new Uint8Array(await readFile('tests/fixtures/nested_v73.mat'));
    const generic = await readDataFile({ name: 'nested.h5', data: bytes });
    const variable = generic.variables.find((item) => item.name === 'science/deep/cube');
    expect(generic.format).toBe('h5');
    expect(variable?.shape).toEqual([3, 2, 4]);
    expect(variable?.data).toBeUndefined();
    const loaded = await ensureVariableLoaded(variable!);
    expect(valuesOf(loaded.data)).toEqual(Array.from({ length: 24 }, (_, index) => index + 100));
    const mat = await readDataFile({ name: 'nested.mat', data: bytes });
    expect(mat.format).toBe('v7.3');
    expect(mat.variables.find((item) => item.name === 'science/deep/cube')?.shape).toEqual([4, 2, 3]);
  });

  it('advertises all extensions and rejects unknown inputs clearly', async () => {
    expect(readerRegistry.fileDialogAccept()).toContain('.hdf5');
    expect(readerRegistry.fileDialogAccept()).toContain('.tiff');
    expect(readerRegistry.fileDialogAccept()).toContain('.raw');
    expect(readerRegistry.fileDialogAccept()).toContain('.img');
    expect(readerRegistry.fileDialogAccept()).toContain('.dat');
    await expect(readDataFile({ name: 'bad.xyz', data: new Uint8Array([1]) })).rejects.toThrow('不支持的文件类型');
  });

  it('pairs same-directory ENVI files once and excludes orphan binaries', async () => {
    const header = new File([enviHeader('bip')], 'cube.hdr');
    const raw = new File([numericPayload('<f4', [1, 7, 2, 8, 3, 9, 4, 10, 5, 11, 6, 12])], 'cube.RAW');
    const orphan = new File([new Uint8Array([1])], 'orphan.raw');
    Object.defineProperty(header, 'webkitRelativePath', { value: 'scan/cube.hdr' });
    Object.defineProperty(raw, 'webkitRelativePath', { value: 'scan/cube.RAW' });
    Object.defineProperty(orphan, 'webkitRelativePath', { value: 'scan/orphan.raw' });
    expect(filterSupportedFiles([orphan, raw, header])).toEqual([raw, header]);
    const selected = [];
    for await (const file of selectLocalFiles([raw, orphan, header])) selected.push(file);
    expect(selected).toHaveLength(1);
    expect(selected[0].path).toBe('scan/cube.hdr');
    expect(selected[0].companion?.name).toBe('cube.RAW');
    const parsed = await readDataFile(selected[0]);
    expect(parsed.format).toBe('envi');
    expect(parsed.variables[0].shape).toEqual([2, 3, 2]);
  });
});
