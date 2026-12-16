import { describe, expect, it, vi } from 'vitest';
import { ParserClient } from '../src/workers/parserClient';

type FakeRequest = {
  id: string;
  type: 'parse' | 'load' | 'release';
  fileId: string;
  input?: { name: string; data: ArrayBuffer; companion?: { name: string; data: ArrayBuffer }; path?: string };
  variableName?: string;
};

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  readonly messages: FakeRequest[] = [];
  readonly transfers: Transferable[][] = [];

  constructor(private readonly responder: (message: FakeRequest) => unknown) {}

  postMessage = vi.fn((message: FakeRequest, transfer: Transferable[]) => {
    this.messages.push(message);
    this.transfers.push(transfer);
    const response = this.responder(message);
    if (response) queueMicrotask(() => this.onmessage?.({ data: response } as MessageEvent));
  });

  terminate = vi.fn(() => {
    this.terminated = true;
  });
}

describe('ParserClient Worker 协议', () => {
  it('生成稳定 fileId、安装 v7.3 loader、复用并发加载并 release', async () => {
    let loads = 0;
    const worker = new FakeWorker((message) => {
      if (message.type === 'parse') {
        return {
          id: message.id,
          type: 'parse',
          file: {
            id: message.fileId,
            name: message.input!.name,
            path: message.input!.path,
            size: message.input!.data.byteLength,
            format: 'v7.3',
            variables: [{ name: 'HSI', shape: [2, 2], dtype: 'float64' }],
          },
        };
      }
      if (message.type === 'load') {
        loads += 1;
        return {
          id: message.id,
          type: 'load',
          data: new Float64Array([1, 2, 3, 4]),
          shape: [2, 2],
        };
      }
      return { id: message.id, type: 'release', fileId: message.fileId };
    });
    const client = new ParserClient(() => worker as unknown as Worker);
    const buffer = new ArrayBuffer(16);
    const file = await client.parse({ name: 'demo.mat', path: 'folder/demo.mat', data: buffer });

    expect(file.id).toBe(worker.messages[0].fileId);
    expect(file.path).toBe('folder/demo.mat');
    expect(worker.transfers[0]).toEqual([buffer]);
    expect(file.variables[0].loader).toBeTypeOf('function');

    const [first, second] = await Promise.all([
      file.variables[0].loader!(),
      file.variables[0].loader!(),
    ]);
    expect(Array.from(first.data, Number)).toEqual([1, 2, 3, 4]);
    expect(second).toBe(first);
    expect(loads).toBe(1);
    expect(new Set(worker.messages.map((message) => message.id)).size).toBe(worker.messages.length);

    await client.release(file.id);
    expect(worker.messages.at(-1)).toMatchObject({ type: 'release', fileId: file.id });
    client.terminate();
  });

  it('为通用 HDF5 安装 loader，并在一次 ENVI 请求中转移头文件与 companion', async () => {
    const worker = new FakeWorker((message) => ({
      id: message.id,
      type: 'parse',
      file: {
        id: message.fileId,
        name: message.input!.name,
        size: message.input!.data.byteLength,
        format: message.input!.name.endsWith('.h5') ? 'h5' : 'envi',
        variables: [{ name: 'cube', shape: [1], dtype: 'float32' }],
      },
    }));
    const client = new ParserClient(() => worker as unknown as Worker);
    const h5 = await client.parse({ name: 'cube.h5', data: new ArrayBuffer(8) });
    expect(h5.variables[0].loader).toBeTypeOf('function');

    const header = new ArrayBuffer(4);
    const raw = new ArrayBuffer(12);
    const envi = await client.parse({
      name: 'cube.hdr', data: header, companion: { name: 'cube.raw', data: raw },
    });
    expect(envi.format).toBe('envi');
    expect(envi.variables[0].loader).toBeUndefined();
    expect(worker.transfers[1]).toEqual([header, raw]);
    client.terminate();
  });

  it('Worker 错误按请求 id reject，并保留原始错误名称', async () => {
    const worker = new FakeWorker((message) => ({
      id: message.id,
      type: 'error',
      error: { name: 'MatReadError', message: '解析坏文件' },
    }));
    const client = new ParserClient(() => worker as unknown as Worker);
    await expect(client.parse({ name: 'bad.mat', data: new ArrayBuffer(0) }))
      .rejects.toMatchObject({ name: 'MatReadError', message: '解析坏文件' });
    client.terminate();
  });

  it('terminate 拒绝在途请求并停止 Worker', async () => {
    const worker = new FakeWorker(() => undefined);
    const client = new ParserClient(() => worker as unknown as Worker);
    const pending = client.parse({ name: 'slow.mat', data: new ArrayBuffer(0) });
    const assertion = expect(pending).rejects.toThrow('MAT Worker 已终止');
    client.terminate();
    await assertion;
    expect(worker.terminated).toBe(true);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});
