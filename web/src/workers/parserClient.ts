import type { MatFile, MatVariable, NumericArray } from '../types/mat';

/** Store 与 Worker 共用的运行时文件类型；id 仅存在于网页运行时。 */
export interface CachedMatFile extends MatFile {
  id: string;
  path?: string;
}

export interface MatInput {
  name: string;
  data: ArrayBuffer;
  /** ENVI .hdr files carry their paired raw data through the same Worker request. */
  companion?: { name: string; data: ArrayBuffer };
  path?: string;
}

export interface LoadedVariableData {
  data: NumericArray;
  shape: number[];
  imag?: Float32Array | Float64Array;
}

type WorkerRequest =
  | { id: string; type: 'parse'; fileId: string; input: MatInput }
  | { id: string; type: 'load'; fileId: string; variableName: string }
  | { id: string; type: 'release'; fileId: string };

type WorkerResponse =
  | { id: string; type: 'parse'; file: CachedMatFile }
  | { id: string; type: 'load'; data: NumericArray; shape: number[]; imag?: Float32Array | Float64Array }
  | { id: string; type: 'release'; fileId: string }
  | { id: string; type: 'error'; error: { name: string; message: string; stack?: string } };

interface PendingRequest {
  resolve: (response: WorkerResponse) => void;
  reject: (error: Error) => void;
}

/** 主线程 Worker 客户端：关联请求、恢复 v7.3 加载器并集中处理释放。 */
export class ParserClient {
  private worker?: Worker;
  private requestSequence = 0;
  private fileSequence = 0;
  private readonly pending = new Map<string, PendingRequest>();

  constructor(private readonly workerFactory?: () => Worker) {}

  async parse(input: MatInput): Promise<CachedMatFile> {
    const fileId = this.createFileId();
    const response = await this.request({
      id: this.createRequestId(),
      type: 'parse',
      fileId,
      input,
    }, input.companion ? [input.data, input.companion.data] : [input.data]);
    if (response.type !== 'parse') throw new Error('MAT Worker 返回了错误的解析响应');
    const file = response.file;
    if (file.format === 'v7.3' || file.format === 'h5') {
      for (const variable of file.variables) this.installLoader(file.id, variable);
    }
    return file;
  }

  /** 清理 Worker 内对应的原始 MatFile；未启动 Worker 时为零成本操作。 */
  async release(fileId: string): Promise<void> {
    if (!this.worker) return;
    const response = await this.request({ id: this.createRequestId(), type: 'release', fileId });
    if (response.type !== 'release') throw new Error('MAT Worker 返回了错误的释放响应');
  }

  /** 终止后台线程并拒绝全部在途请求；后续 parse 可重新惰性创建 Worker。 */
  terminate(): void {
    this.worker?.terminate();
    this.worker = undefined;
    this.rejectPending(new Error('MAT Worker 已终止'));
  }

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    this.worker = this.workerFactory?.() ?? new Worker(
      new URL('./matParser.worker.ts', import.meta.url),
      { type: 'module' },
    );
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.handleMessage(event.data);
    this.worker.onerror = () => {
      this.worker?.terminate();
      this.worker = undefined;
      this.rejectPending(new Error('MAT Worker 运行失败'));
    };
    this.worker.onmessageerror = () => {
      this.worker?.terminate();
      this.worker = undefined;
      this.rejectPending(new Error('MAT Worker 消息反序列化失败'));
    };
    return this.worker;
  }

  private request(message: WorkerRequest, transfer: Transferable[] = []): Promise<WorkerResponse> {
    return new Promise((resolve, reject) => {
      this.pending.set(message.id, { resolve, reject });
      try {
        this.getWorker().postMessage(message, transfer);
      } catch (error) {
        this.pending.delete(message.id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private handleMessage(response: WorkerResponse): void {
    const pending = this.pending.get(response.id);
    if (!pending) return;
    this.pending.delete(response.id);
    if (response.type === 'error') {
      const error = new Error(response.error.message);
      error.name = response.error.name;
      if (response.error.stack) error.stack = response.error.stack;
      pending.reject(error);
      return;
    }
    pending.resolve(response);
  }

  private installLoader(fileId: string, variable: MatVariable): void {
    let loading: Promise<LoadedVariableData> | undefined;
    variable.loader = () => {
      if (variable.data) {
        return Promise.resolve({ data: variable.data, shape: variable.shape, imag: variable.imag });
      }
      if (loading) return loading;
      loading = this.load(fileId, variable.name).then((loaded) => {
        variable.data = loaded.data;
        variable.shape = loaded.shape;
        variable.imag = loaded.imag;
        return loaded;
      }).finally(() => {
        loading = undefined;
      });
      return loading;
    };
  }

  private async load(fileId: string, variableName: string): Promise<LoadedVariableData> {
    const response = await this.request({ id: this.createRequestId(), type: 'load', fileId, variableName });
    if (response.type !== 'load') throw new Error('MAT Worker 返回了错误的变量响应');
    return { data: response.data, shape: response.shape, imag: response.imag };
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  private createRequestId(): string {
    this.requestSequence += 1;
    return `request-${this.requestSequence}`;
  }

  private createFileId(): string {
    const uuid = globalThis.crypto?.randomUUID?.();
    if (uuid) return uuid;
    this.fileSequence += 1;
    return `mat-${Date.now().toString(36)}-${this.fileSequence.toString(36)}`;
  }
}

export const parserClient = new ParserClient();
