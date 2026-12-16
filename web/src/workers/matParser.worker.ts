import { ensureVariableLoaded, readDataFile } from '../core/matReader';
import type { CachedMatFile, MatInput } from './parserClient';

interface ParseRequest {
  id: string;
  type: 'parse';
  fileId: string;
  input: MatInput;
}

interface LoadRequest {
  id: string;
  type: 'load';
  fileId: string;
  variableName: string;
}

interface ReleaseRequest {
  id: string;
  type: 'release';
  fileId: string;
}

type WorkerRequest = ParseRequest | LoadRequest | ReleaseRequest;

/** 原始对象只留在 Worker，v7.3 的 loader 闭包绝不跨线程结构化克隆。 */
const originalFiles = new Map<string, CachedMatFile>();

function metadataOnly(file: CachedMatFile): CachedMatFile {
  return {
    ...file,
    variables: file.variables.map((variable) => ({
      name: variable.name,
      shape: variable.shape,
      dtype: variable.dtype,
      stats: variable.stats,
    })),
  };
}

function post(message: unknown, transfer: Transferable[] = []): void {
  const scope = self as unknown as {
    postMessage: (value: unknown, transfer?: Transferable[]) => void;
  };
  scope.postMessage(message, transfer);
}

function errorResponse(id: string, error: unknown): void {
  const normalized = error instanceof Error ? error : new Error(String(error));
  post({
    id,
    type: 'error',
    error: { name: normalized.name, message: normalized.message, stack: normalized.stack },
  });
}

async function handleParse(request: ParseRequest): Promise<void> {
  const parsed = await readDataFile(request.input);
  const file: CachedMatFile = {
    ...parsed,
    id: request.fileId,
    path: request.input.path,
  };
  if (file.format === 'v7.3' || file.format === 'h5') {
    originalFiles.set(file.id, file);
    post({ id: request.id, type: 'parse', file: metadataOnly(file) });
    return;
  }
  // v5 已完整解析，数据缓冲区直接转移给主线程；Worker 不保留重复副本。
  const transfer: Transferable[] = [];
  const seen = new Set<ArrayBuffer>();
  for (const variable of file.variables) {
    for (const data of [variable.data, variable.imag]) {
      if (data?.buffer instanceof ArrayBuffer && !seen.has(data.buffer)) {
        seen.add(data.buffer);
        transfer.push(data.buffer);
      }
    }
  }
  post({ id: request.id, type: 'parse', file }, transfer);
}

async function handleLoad(request: LoadRequest): Promise<void> {
  const file = originalFiles.get(request.fileId);
  if (!file) throw new Error(`文件 ${request.fileId} 已从 Worker 缓存释放`);
  const variable = file.variables.find((item) => item.name === request.variableName);
  if (!variable) throw new Error(`文件 ${file.name} 中不存在变量 ${request.variableName}`);
  const loaded = await ensureVariableLoaded(variable);
  const data = loaded.data;
  if (!data) throw new Error(`变量 ${variable.name} 加载后仍无数据`);
  const transfer: Transferable[] = [];
  if (data.buffer instanceof ArrayBuffer) transfer.push(data.buffer);
  if (loaded.imag?.buffer instanceof ArrayBuffer && loaded.imag.buffer !== data.buffer) {
    transfer.push(loaded.imag.buffer);
  }
  post({
    id: request.id,
    type: 'load',
    data,
    shape: loaded.shape,
    imag: loaded.imag,
  }, transfer);
  // Transfer 会 detach Worker 侧缓冲区；清除旧引用，后续重复选择可重新懒加载。
  variable.data = undefined;
  variable.imag = undefined;
}

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  void (async () => {
    try {
      if (request.type === 'parse') await handleParse(request);
      else if (request.type === 'load') await handleLoad(request);
      else {
        originalFiles.delete(request.fileId);
        post({ id: request.id, type: 'release', fileId: request.fileId });
      }
    } catch (error) {
      errorResponse(request.id, error);
    }
  })();
});
