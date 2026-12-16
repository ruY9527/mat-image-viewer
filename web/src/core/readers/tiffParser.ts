import { inflateSync, unzlibSync } from 'fflate';
import type { MatFile, NumericArray } from '../../types/mat';
import { MatReadError } from './errors';
import { bytesOf } from './types';

interface IfdEntry {
  type: number;
  count: number;
  valueOffset: number;
}

interface TiffPage {
  width: number;
  height: number;
  samples: number;
  bits: number;
  sampleFormat: number;
  compression: number;
  rowsPerStrip: number;
  stripOffsets: number[];
  stripByteCounts: number[];
  littleEndian: boolean;
}

const TYPE_SIZES: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8,
};

function positiveInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new MatReadError(`TIFF ${field} 无效：${value}`);
  return value;
}

function decodePackBits(input: Uint8Array, expected: number): Uint8Array {
  const output = new Uint8Array(expected);
  let source = 0;
  let target = 0;
  while (source < input.length && target < expected) {
    const control = (input[source++] << 24) >> 24;
    if (control >= 0) {
      const length = control + 1;
      if (source + length > input.length || target + length > expected) throw new MatReadError('TIFF PackBits 数据损坏或越界');
      output.set(input.subarray(source, source + length), target);
      source += length;
      target += length;
    } else if (control !== -128) {
      if (source >= input.length) throw new MatReadError('TIFF PackBits 重复单元缺少字节');
      const length = 1 - control;
      if (target + length > expected) throw new MatReadError('TIFF PackBits 解压长度越界');
      output.fill(input[source++], target, target + length);
      target += length;
    }
  }
  if (target !== expected) throw new MatReadError(`TIFF PackBits 数据不完整：期望 ${expected} 字节，得到 ${target} 字节`);
  return output;
}

function inflateTiff(input: Uint8Array): Uint8Array {
  try {
    return unzlibSync(input);
  } catch {
    try {
      return inflateSync(input);
    } catch (error) {
      throw new MatReadError(`TIFF Deflate 解压失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function createArray(sampleFormat: number, bits: number, length: number): { data: NumericArray; dtype: string } {
  if (sampleFormat === 1 && bits === 8) return { data: new Uint8Array(length), dtype: 'uint8' };
  if (sampleFormat === 1 && bits === 16) return { data: new Uint16Array(length), dtype: 'uint16' };
  if (sampleFormat === 2 && bits === 16) return { data: new Int16Array(length), dtype: 'int16' };
  if (sampleFormat === 3 && bits === 32) return { data: new Float32Array(length), dtype: 'float32' };
  if (sampleFormat === 3 && bits === 64) return { data: new Float64Array(length), dtype: 'float64' };
  const formatName = sampleFormat === 1 ? 'uint' : sampleFormat === 2 ? 'int' : sampleFormat === 3 ? 'float' : `SampleFormat ${sampleFormat}`;
  throw new MatReadError(`不支持的 TIFF 像素类型：${formatName}${bits}；轻量 Reader 支持 uint8/uint16/int16/float32/float64`);
}

function decodePage(bytes: Uint8Array, page: TiffPage): NumericArray {
  const pixelCount = page.width * page.height * page.samples;
  if (!Number.isSafeInteger(pixelCount)) throw new MatReadError('TIFF 页面尺寸过大');
  const { data } = createArray(page.sampleFormat, page.bits, pixelCount);
  const sampleBytes = page.bits / 8;
  const rowBytes = page.width * page.samples * sampleBytes;
  const expectedStrips = Math.ceil(page.height / page.rowsPerStrip);
  if (page.stripOffsets.length !== expectedStrips || page.stripByteCounts.length !== expectedStrips) {
    throw new MatReadError(`TIFF Strip 数量不匹配：期望 ${expectedStrips}，Offsets=${page.stripOffsets.length}，ByteCounts=${page.stripByteCounts.length}`);
  }
  for (let strip = 0; strip < expectedStrips; strip += 1) {
    const offset = page.stripOffsets[strip];
    const byteCount = page.stripByteCounts[strip];
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(byteCount) || offset < 0 || byteCount < 0 || offset + byteCount > bytes.byteLength) {
      throw new MatReadError(`TIFF Strip ${strip + 1} 越界`);
    }
    const rows = Math.min(page.rowsPerStrip, page.height - strip * page.rowsPerStrip);
    const expectedBytes = rows * rowBytes;
    const compressed = bytes.subarray(offset, offset + byteCount);
    let stripData: Uint8Array;
    if (page.compression === 1) stripData = compressed;
    else if (page.compression === 8 || page.compression === 32946) stripData = inflateTiff(compressed);
    else stripData = decodePackBits(compressed, expectedBytes);
    if (stripData.byteLength < expectedBytes) {
      throw new MatReadError(`TIFF Strip ${strip + 1} 数据不完整：期望 ${expectedBytes} 字节，得到 ${stripData.byteLength} 字节`);
    }
    const view = new DataView(stripData.buffer, stripData.byteOffset, stripData.byteLength);
    const pageOffset = strip * page.rowsPerStrip * page.width * page.samples;
    for (let index = 0; index < rows * page.width * page.samples; index += 1) {
      const position = index * sampleBytes;
      let value: number;
      if (page.sampleFormat === 3 && page.bits === 32) value = view.getFloat32(position, page.littleEndian);
      else if (page.sampleFormat === 3) value = view.getFloat64(position, page.littleEndian);
      else if (page.sampleFormat === 2) value = view.getInt16(position, page.littleEndian);
      else if (page.bits === 8) value = view.getUint8(position);
      else value = view.getUint16(position, page.littleEndian);
      (data as Float64Array)[pageOffset + index] = value;
    }
  }
  return data;
}

/** Read classic TIFF (II/MM, 32-bit IFD offsets), including multi-page strip data. */
export function parseTiff(input: ArrayBuffer | Uint8Array, name = 'local.tiff'): MatFile {
  const bytes = bytesOf(input);
  if (bytes.byteLength === 0) throw new MatReadError('TIFF 文件为空');
  if (bytes.byteLength < 8) throw new MatReadError('TIFF 文件损坏：头部不足 8 字节');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const byteOrder = String.fromCharCode(bytes[0], bytes[1]);
  if (byteOrder !== 'II' && byteOrder !== 'MM') throw new MatReadError('TIFF 文件损坏：字节序标记必须为 II 或 MM');
  const littleEndian = byteOrder === 'II';
  if (view.getUint16(2, littleEndian) !== 42) throw new MatReadError('不支持的 TIFF：仅支持 classic TIFF（Magic 42），BigTIFF 请使用桌面版');
  let ifdOffset = view.getUint32(4, littleEndian);
  if (ifdOffset === 0) throw new MatReadError('TIFF 文件不包含 IFD/图像页');

  const pages: TiffPage[] = [];
  const visited = new Set<number>();
  while (ifdOffset !== 0) {
    if (visited.has(ifdOffset)) throw new MatReadError('TIFF IFD 链存在循环');
    visited.add(ifdOffset);
    if (ifdOffset + 2 > bytes.byteLength) throw new MatReadError('TIFF IFD 偏移越界');
    const entryCount = view.getUint16(ifdOffset, littleEndian);
    const ifdEnd = ifdOffset + 2 + entryCount * 12 + 4;
    if (entryCount === 0 || ifdEnd > bytes.byteLength) throw new MatReadError('TIFF IFD 为空或越界');
    const entries = new Map<number, IfdEntry>();
    for (let index = 0; index < entryCount; index += 1) {
      const position = ifdOffset + 2 + index * 12;
      entries.set(view.getUint16(position, littleEndian), {
        type: view.getUint16(position + 2, littleEndian),
        count: view.getUint32(position + 4, littleEndian),
        valueOffset: position + 8,
      });
    }
    const values = (tag: number): number[] | undefined => {
      const entry = entries.get(tag);
      if (!entry) return undefined;
      const typeSize = TYPE_SIZES[entry.type];
      if (!typeSize || ![1, 3, 4].includes(entry.type)) throw new MatReadError(`TIFF Tag ${tag} 使用了不支持的字段类型 ${entry.type}`);
      const byteLength = typeSize * entry.count;
      const start = byteLength <= 4 ? entry.valueOffset : view.getUint32(entry.valueOffset, littleEndian);
      if (!Number.isSafeInteger(byteLength) || start < 0 || start + byteLength > bytes.byteLength) {
        throw new MatReadError(`TIFF Tag ${tag} 的值越界`);
      }
      const result: number[] = [];
      for (let index = 0; index < entry.count; index += 1) {
        const position = start + index * typeSize;
        if (entry.type === 1) result.push(view.getUint8(position));
        else if (entry.type === 3) result.push(view.getUint16(position, littleEndian));
        else result.push(view.getUint32(position, littleEndian));
      }
      return result;
    };
    const scalar = (tag: number, fallback?: number): number => {
      const found = values(tag);
      if (!found) {
        if (fallback !== undefined) return fallback;
        throw new MatReadError(`TIFF 缺少必需 Tag ${tag}`);
      }
      if (found.length !== 1) throw new MatReadError(`TIFF Tag ${tag} 应为单值`);
      return found[0];
    };
    const width = positiveInteger(scalar(256), 'ImageWidth');
    const height = positiveInteger(scalar(257), 'ImageLength');
    const samples = positiveInteger(scalar(277, 1), 'SamplesPerPixel');
    const bitsValues = values(258) ?? [1];
    if (bitsValues.length !== 1 && bitsValues.length !== samples) throw new MatReadError('TIFF BitsPerSample 与 SamplesPerPixel 不匹配');
    if (!bitsValues.every((value) => value === bitsValues[0])) throw new MatReadError('TIFF 不支持各通道不同 BitsPerSample');
    const sampleFormatValues = values(339) ?? [1];
    if (!sampleFormatValues.every((value) => value === sampleFormatValues[0])) throw new MatReadError('TIFF 不支持各通道不同 SampleFormat');
    const compression = scalar(259, 1);
    if (![1, 8, 32946, 32773].includes(compression)) {
      throw new MatReadError(`不支持的 TIFF Compression=${compression}；轻量 Reader 支持 1/Deflate/PackBits，其他压缩请使用桌面版`);
    }
    if (scalar(317, 1) !== 1) throw new MatReadError('TIFF 暂不支持 Predictor=2/3，请使用桌面版');
    if (scalar(284, 1) !== 1) throw new MatReadError('TIFF 暂不支持 PlanarConfiguration=2（分通道平面）');
    const photometric = scalar(262, 1);
    if (photometric === 3) throw new MatReadError('TIFF 调色板图像暂不受轻量 Reader 支持，请使用桌面版');
    const rowsPerStrip = positiveInteger(scalar(278, height), 'RowsPerStrip');
    const stripOffsets = values(273);
    const stripByteCounts = values(279);
    if (!stripOffsets || !stripByteCounts) throw new MatReadError('TIFF 缺少 StripOffsets 或 StripByteCounts');
    pages.push({
      width, height, samples, bits: bitsValues[0], sampleFormat: sampleFormatValues[0],
      compression, rowsPerStrip, stripOffsets, stripByteCounts, littleEndian,
    });
    ifdOffset = view.getUint32(ifdEnd - 4, littleEndian);
  }

  const first = pages[0];
  if (!pages.every((page) => page.width === first.width && page.height === first.height
    && page.samples === first.samples && page.bits === first.bits && page.sampleFormat === first.sampleFormat)) {
    throw new MatReadError('TIFF 多页尺寸或像素类型不一致，无法组成统一数组');
  }
  const decoded = pages.map((page) => decodePage(bytes, page));
  const { dtype } = createArray(first.sampleFormat, first.bits, 0);
  let data = decoded[0];
  if (decoded.length > 1) {
    data = createArray(first.sampleFormat, first.bits, decoded.reduce((sum, page) => sum + page.length, 0)).data;
    let offset = 0;
    for (const page of decoded) {
      data.set(page as never, offset);
      offset += page.length;
    }
  }
  const imageShape = first.samples === 1 ? [first.height, first.width] : [first.height, first.width, first.samples];
  return {
    name,
    size: bytes.byteLength,
    format: 'tiff',
    variables: [{ name: 'image', data, shape: pages.length > 1 ? [pages.length, ...imageShape] : imageShape, dtype }],
  };
}
