export interface SelectedMatFile {
  name: string;
  path?: string;
  data: ArrayBuffer;
}

const SAMPLES = ['demo_hwc.mat', 'demo_chw.mat', 'demo_v73.mat'] as const;

export function availableSamples(): readonly string[] {
  return SAMPLES;
}

/** 静态示例仅通过当前 GitHub Pages 同源相对路径读取，不上传用户文件。 */
export async function loadSample(name: string): Promise<SelectedMatFile> {
  if (!SAMPLES.includes(name as (typeof SAMPLES)[number])) throw new Error('未知内置示例');
  const response = await fetch(`./samples/${name}`);
  if (!response.ok) throw new Error(`示例 ${name} 读取失败（HTTP ${response.status}）`);
  return { name, path: `samples/${name}`, data: await response.arrayBuffer() };
}

export async function selectLocalFile(file: File): Promise<SelectedMatFile | null> {
  if (!file.name.toLowerCase().endsWith('.mat')) return null;
  return {
    name: file.name,
    path: file.webkitRelativePath || file.name,
    data: await file.arrayBuffer(),
  };
}

function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

function readDirectoryBatch(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

async function flattenEntry(entry: FileSystemEntry, prefix = ''): Promise<File[]> {
  if (entry.isFile) return [await entryFile(entry as FileSystemFileEntry)];
  if (!entry.isDirectory) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const files: File[] = [];
  // Chromium 每次最多返回100项，必须读到空批次。
  while (true) {
    const entries = await readDirectoryBatch(reader);
    if (entries.length === 0) break;
    for (const child of entries) {
      files.push(...await flattenEntry(child, `${prefix}${entry.name}/`));
    }
  }
  return files;
}

/** 拖拽支持文件与目录；不支持的条目转换为可读错误。 */
export async function filesFromDrop(transfer: DataTransfer): Promise<File[]> {
  const entries = Array.from(transfer.items)
    .map((item) => item.webkitGetAsEntry())
    .filter((entry): entry is FileSystemEntry => entry !== null);
  if (entries.length === 0) return Array.from(transfer.files);
  const nested = await Promise.all(entries.map((entry) => flattenEntry(entry)));
  return nested.flat();
}

/** 按 Store 消费速度逐份读取，避免 Promise.all 在 LRU 前同时加载所有文件。 */
export async function* selectLocalFiles(files: Iterable<File>): AsyncGenerator<SelectedMatFile> {
  for (const file of files) {
    const selected = await selectLocalFile(file);
    if (selected) yield selected;
  }
}
