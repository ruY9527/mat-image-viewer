import type { MatFile } from '../../types/mat';

export interface DataFileInput {
  name: string;
  data: ArrayBuffer | Uint8Array;
  path?: string;
  /** Paired ENVI binary payload; only present for .hdr inputs. */
  companion?: { name: string; data: ArrayBuffer | Uint8Array };
}

export interface DataReader {
  readonly extensions: readonly string[];
  read(input: DataFileInput): Promise<MatFile> | MatFile;
}

export function bytesOf(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}
