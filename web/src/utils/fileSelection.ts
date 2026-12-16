import { readerRegistry } from '../core/readers/registry';

export interface SelectedMatFile {
  name: string;
  path?: string;
  data: ArrayBuffer;
  companion?: { name: string; data: ArrayBuffer };
}

const SAMPLES = ['demo_hwc.mat', 'demo_chw.mat', 'demo_v73.mat'] as const;
const ENVI_BINARY_EXTENSIONS = ['.raw', '.img', '.dat'] as const;
const draggedPaths = new WeakMap<File, string>();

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

function filePath(file: File): string {
  return draggedPaths.get(file) || file.webkitRelativePath || file.name;
}

function extensionOf(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? name;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
}

function isEnviBinaryName(name: string): boolean {
  const extension = extensionOf(name);
  return extension === '' || (ENVI_BINARY_EXTENSIONS as readonly string[]).includes(extension);
}

function enviStem(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const slash = normalized.lastIndexOf('/');
  const directory = slash >= 0 ? normalized.slice(0, slash + 1) : '';
  const base = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  const dot = base.lastIndexOf('.');
  return `${directory}${dot > 0 ? base.slice(0, dot) : base}`.toLowerCase();
}

function findEnviCompanion(header: File, files: readonly File[], claimed: Set<File>): File | undefined {
  const candidates = files.filter((file) => file !== header && !claimed.has(file)
    && isEnviBinaryName(file.name) && enviStem(filePath(file)) === enviStem(filePath(header)));
  return candidates.sort((a, b) => {
    const rank = (file: File) => {
      const extension = extensionOf(file.name);
      const index = (ENVI_BINARY_EXTENSIONS as readonly string[]).indexOf(extension);
      return index >= 0 ? index : ENVI_BINARY_EXTENSIONS.length;
    };
    return rank(a) - rank(b);
  })[0];
}

export async function selectLocalFile(file: File, companion?: File): Promise<SelectedMatFile | null> {
  if (!readerRegistry.find(file.name)) return null;
  return {
    name: file.name,
    path: filePath(file),
    data: await file.arrayBuffer(),
    companion: companion ? { name: companion.name, data: await companion.arrayBuffer() } : undefined,
  };
}

/** Keep registered files plus only those ENVI binary files paired with a selected .hdr. */
export function filterSupportedFiles(files: Iterable<File>): File[] {
  const all = Array.from(files);
  const claimed = new Set<File>();
  for (const header of all) {
    if (extensionOf(header.name) !== '.hdr') continue;
    const companion = findEnviCompanion(header, all, claimed);
    if (companion) claimed.add(companion);
  }
  return all.filter((file) => Boolean(readerRegistry.find(file.name)) || claimed.has(file));
}

function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

function readDirectoryBatch(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

async function flattenEntry(entry: FileSystemEntry, prefix = ''): Promise<File[]> {
  if (entry.isFile) {
    const file = await entryFile(entry as FileSystemFileEntry);
    draggedPaths.set(file, `${prefix}${file.name}`);
    return [file];
  }
  if (!entry.isDirectory) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const files: File[] = [];
  // Chromium 每次最多返回100项，必须读到空批次。
  while (true) {
    const entries = await readDirectoryBatch(reader);
    if (entries.length === 0) break;
    for (const child of entries) files.push(...await flattenEntry(child, `${prefix}${entry.name}/`));
  }
  return files;
}

/** 拖拽支持文件与目录；目录路径保留用于 ENVI 同名配对。 */
export async function filesFromDrop(transfer: DataTransfer): Promise<File[]> {
  const entries = Array.from(transfer.items)
    .map((item) => item.webkitGetAsEntry())
    .filter((entry): entry is FileSystemEntry => entry !== null);
  if (entries.length === 0) return Array.from(transfer.files);
  const nested = await Promise.all(entries.map((entry) => flattenEntry(entry)));
  return nested.flat();
}

/** 按 Store 消费速度逐份读取，ENVI companion 与头文件合并为同一个 Worker 请求。 */
export async function* selectLocalFiles(files: Iterable<File>): AsyncGenerator<SelectedMatFile> {
  const all = Array.from(files);
  const claimed = new Set<File>();
  const companions = new Map<File, File>();
  for (const header of all) {
    if (extensionOf(header.name) !== '.hdr') continue;
    const companion = findEnviCompanion(header, all, claimed);
    if (companion) {
      claimed.add(companion);
      companions.set(header, companion);
    }
  }
  for (const file of all) {
    if (claimed.has(file)) continue;
    const selected = await selectLocalFile(file, companions.get(file));
    if (selected) yield selected;
  }
}
