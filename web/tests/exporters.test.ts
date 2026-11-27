import { strFromU8, strToU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildImageFilename,
  canvasToBlob,
  exportFilesToZip,
  safeFilenamePart,
  spectrumChartToCanvas,
  spectrumCsv,
  type SpectrumPoint,
} from '../src/core/exporters';
import { processImage } from '../src/core/imageProcessor';
import { DEFAULT_SETTINGS } from '../src/types/settings';
import type { CachedMatFile } from '../src/workers/parserClient';
import { downloadText } from '../src/utils/download';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('光谱 CSV', () => {
  it('使用 RFC4180 转义并保留 NaN / Infinity 可读值', () => {
    const points: SpectrumPoint[] = [{
      id: 'p1', label: 'P,"1"\nnext', x: 2, y: 3,
      values: [1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY], color: '#fff',
    }, {
      id: 'p2', label: 'plain', x: 4, y: 5, values: [7], color: '#000',
    }];
    const csv = spectrumCsv(points);
    expect(csv.startsWith('\uFEFF')).toBe(false);
    expect(csv).toBe([
      'Band,point label,x,y,value',
      '0,"P,""1""\nnext",2,3,1.5',
      '1,"P,""1""\nnext",2,3,NaN',
      '2,"P,""1""\nnext",2,3,Infinity',
      '3,"P,""1""\nnext",2,3,-Infinity',
      '0,plain,4,5,7',
      '',
    ].join('\r\n'));
  });

  it('空光谱图给出明确错误', () => {
    expect(() => spectrumChartToCanvas([])).toThrow('没有可绘制的光谱数据');
  });
});

describe('安全文件名与浏览器格式检测', () => {
  it('清理路径字符、保留 Unicode 并规避 Windows 保留名', () => {
    expect(safeFilenamePart('  CON  ')).toBe('_CON');
    expect(safeFilenamePart('  ../高光谱:a/b*.mat  ')).toBe('_高光谱_a_b_.mat');
    expect(safeFilenamePart('...')).toBe('image');

    const variable = {
      name: 'parent/field*', data: new Float64Array(2 * 2 * 3).fill(1),
      shape: [2, 2, 3], dtype: 'float64',
    };
    const single = processImage(variable, {
      ...DEFAULT_SETTINGS, dimension_mode: 'HWC', band_index: 1,
    });
    expect(buildImageFilename('  ../坏:文件.mat  ', variable.name, single))
      .toBe('_坏_文件_parent_field__band1.png');
    const rgb = processImage(variable, {
      ...DEFAULT_SETTINGS, dimension_mode: 'HWC', display_mode: 'RGB',
      red_band: 2, green_band: 1, blue_band: 0,
    });
    expect(buildImageFilename('demo.mat', variable.name, rgb, 'jpeg'))
      .toBe('demo_parent_field__RGB_r2_g1_b0.jpg');
  });

  it('编码器静默回退为其他 MIME 时明确失败', async () => {
    const fakeCanvas = {
      toBlob: (callback: BlobCallback) => callback(new Blob(['png'], { type: 'image/png' })),
    } as HTMLCanvasElement;
    await expect(canvasToBlob(fakeCanvas, 'webp')).rejects.toThrow('不支持 WEBP 导出');
  });
});

describe('批量 ZIP 导出', () => {
  const settings = { ...DEFAULT_SETTINGS, normalize: false, normalize_mode: 'NONE' as const };

  it('选择当前变量、执行懒加载、逐文件继续并用 fflate 打包去重', async () => {
    let lazyLoads = 0;
    const files: CachedMatFile[] = [{
      id: 'f1', name: 'same.mat', size: 0, format: 'v7.3', variables: [{
        name: 'other', data: new Float64Array([9, 9, 9, 9]), shape: [2, 2], dtype: 'float64',
      }, {
        name: 'image', shape: [2, 2], dtype: 'float64',
        loader: async () => {
          lazyLoads += 1;
          return { data: new Float64Array([0, 1, 2, 3]), shape: [2, 2] };
        },
      }],
    }, {
      id: 'f2', name: 'same.mat', size: 0, format: 'v5', variables: [{
        name: 'image', data: new Float64Array([4, 5, 6, 7]), shape: [2, 2], dtype: 'float64',
      }],
    }, {
      id: 'bad', name: 'bad.mat', size: 0, format: 'v5', variables: [{
        name: 'vector', data: new Float64Array([1, 2, 3, 4]), shape: [4], dtype: 'float64',
      }],
    }];
    const progress: Array<[number, number, string]> = [];
    let yields = 0;
    const output = await exportFilesToZip(files, 'f1', 'image', settings,
      (done, total, name) => progress.push([done, total, name]), {
        // 仅替代 Canvas 编码；变量选择、懒加载、真实渲染管线与 ZIP 均实际执行。
        renderPng: async (file, variable, result) => new Blob([
          strToU8(`${file.id}:${variable.name}:${result.raster.data.join(',')}`),
        ], { type: 'image/png' }),
        yieldToUi: async () => { yields += 1; },
      });

    expect(lazyLoads).toBe(1);
    expect(files[0].variables[1].data).toBeInstanceOf(Float64Array);
    expect(output.blob.type).toBe('application/zip');
    expect(output.failures).toHaveLength(1);
    expect(output.failures[0]).toContain('bad.mat');
    expect(progress).toEqual([[1, 3, 'same.mat'], [2, 3, 'same.mat'], [3, 3, 'bad.mat']]);
    expect(yields).toBe(3);

    const entries = unzipSync(new Uint8Array(await output.blob.arrayBuffer()));
    expect(Object.keys(entries)).toEqual(['same_image.png', 'same_image_2.png']);
    expect(strFromU8(entries['same_image.png'])).toBe('f1:image:0,1,2,3');
    expect(strFromU8(entries['same_image_2.png'])).toBe('f2:image:4,5,6,7');
  });

  it('全部文件失败时抛出汇总错误', async () => {
    const files: CachedMatFile[] = [{
      id: 'bad-loader', name: 'broken.mat', size: 0, format: 'v7.3', variables: [{
        name: 'image', shape: [2, 2], dtype: 'float64',
        loader: async () => { throw new Error('HDF5 读取失败'); },
      }],
    }];
    await expect(exportFilesToZip(files, null, null, settings, undefined, {
      yieldToUi: async () => undefined,
    })).rejects.toThrow('全部 1 个文件导出失败：broken.mat：HDF5 读取失败');
  });
});

describe('文本下载', () => {
  it('CSV Blob 添加 UTF-8 BOM，并回收下载链接', async () => {
    const anchor = { style: {}, click: vi.fn(), remove: vi.fn() } as unknown as HTMLAnchorElement;
    const appendChild = vi.fn();
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { appendChild },
    });
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fixture');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    downloadText('Band,value\r\n0,1\r\n', '光谱.csv', 'text/csv;charset=utf-8');
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob.type).toBe('text/csv;charset=utf-8');
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()).slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(await blob.text()).toBe('Band,value\r\n0,1\r\n');
    expect(anchor.download).toBe('光谱.csv');
    expect(anchor.click).toHaveBeenCalledOnce();
    expect(appendChild).toHaveBeenCalledWith(anchor);
    expect(anchor.remove).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:fixture');
  });
});
