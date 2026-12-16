import type { MatFile } from '../../types/mat';
import { parseEnvi } from './enviParser';
import { MatReadError } from './errors';
import { matDataReader } from './matDataReader';
import { parseNpy, parseNpz } from './npyParser';
import { parseTiff } from './tiffParser';
import type { DataFileInput, DataReader } from './types';
import { parseHdf5 } from '../matV73Parser';

const hdf5Reader: DataReader = {
  extensions: ['.h5', '.hdf5'],
  read: (input) => parseHdf5(input.data, input.name),
};

const enviReader: DataReader = {
  extensions: ['.hdr'],
  read: (input) => parseEnvi(input.data, input.companion?.data, input.name),
};

export const defaultReaders: readonly DataReader[] = [
  matDataReader,
  { extensions: ['.npy'], read: (input) => parseNpy(input.data, input.name) },
  { extensions: ['.npz'], read: (input) => parseNpz(input.data, input.name) },
  hdf5Reader,
  { extensions: ['.tif', '.tiff'], read: (input) => parseTiff(input.data, input.name) },
  enviReader,
];

function extensionOf(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? name;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
}

/** Extension-based, additive registry shared by direct parsing and the Worker. */
export class ReaderRegistry {
  private readonly readers = new Map<string, DataReader>();

  constructor(readers: readonly DataReader[] = defaultReaders) {
    for (const reader of readers) this.register(reader);
  }

  register(reader: DataReader): void {
    for (const extension of reader.extensions) this.readers.set(extension.toLowerCase(), reader);
  }

  supportedExtensions(): string[] {
    return [...this.readers.keys()];
  }

  fileDialogAccept(): string {
    // ENVI companions are not standalone readers, but must remain selectable beside .hdr.
    return [...this.supportedExtensions(), '.raw', '.img', '.dat'].join(',');
  }

  find(name: string): DataReader | undefined {
    return this.readers.get(extensionOf(name));
  }

  async read(input: DataFileInput): Promise<MatFile> {
    const reader = this.find(input.name);
    if (!reader) {
      throw new MatReadError(`不支持的文件类型：${input.name}；支持 ${this.supportedExtensions().join('、')}（ENVI 请同时提供同名数据文件）`);
    }
    return reader.read(input);
  }
}

export const readerRegistry = new ReaderRegistry();
