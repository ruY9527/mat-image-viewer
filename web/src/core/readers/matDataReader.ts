import type { MatFile } from '../../types/mat';
import { parseMatV5 } from '../matV5Parser';
import { parseMatV73 } from '../matV73Parser';
import type { DataReader } from './types';
import { bytesOf } from './types';

export function isHdf5(bytes: Uint8Array): boolean {
  const signature = [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a];
  return bytes.length >= 8 && signature.every((byte, index) => bytes[index] === byte);
}

/** Legacy MAT dispatch remains an independent reader in the common registry. */
export async function readMatData(input: ArrayBuffer | Uint8Array, name = 'local.mat'): Promise<MatFile> {
  const bytes = bytesOf(input);
  return isHdf5(bytes) ? parseMatV73(bytes, name) : parseMatV5(bytes, name);
}

export const matDataReader: DataReader = {
  extensions: ['.mat'],
  read: (input) => readMatData(input.data, input.name),
};
