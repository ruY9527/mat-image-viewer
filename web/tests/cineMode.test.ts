import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CineMode, nextCineIndex } from '../src/components/CineMode';
import { ParameterPanel } from '../src/components/ParameterPanel';
import { StatusBar } from '../src/components/StatusBar';
import { ImageProcessor } from '../src/core/imageProcessor';
import { useViewerStore } from '../src/store/viewerStore';
import type { MatVariable } from '../src/types/mat';
import { DEFAULT_SETTINGS } from '../src/types/settings';
import type { CachedMatFile } from '../src/workers/parserClient';

const mocks = vi.hoisted(() => ({ state: undefined as any }));

vi.mock('../src/store/viewerStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/store/viewerStore')>();
  mocks.state = { ...actual.useViewerStore.getState() };
  const useViewerStore = Object.assign(
    (selector: (state: any) => unknown) => selector(mocks.state),
    {
      getState: () => mocks.state,
      setState: (patch: object) => { mocks.state = { ...mocks.state, ...patch }; },
    },
  );
  return { ...actual, useViewerStore };
});

function selectVariable(shape: number[], data: Float64Array) {
  const variable: MatVariable = { name: 'cube', data, shape, dtype: 'float64' };
  const file: CachedMatFile = {
    id: 'id-cine', name: 'cine', path: 'folder/cine.mat', size: 8, format: 'v5', variables: [variable],
  };
  const settings = {
    ...DEFAULT_SETTINGS,
    dimension_mode: 'HWC' as const,
    band_index: 0,
    frame_index: 0,
    normalize: false,
    normalize_mode: 'NONE' as const,
  };
  const result = new ImageProcessor().render(variable, settings);
  useViewerStore.setState({
    files: [file], currentFileId: file.id, currentVariableName: variable.name,
    settings, result, loading: false, error: null,
  });
}

function textContent(html: string): string {
  return html.replace(/<!--.*?-->/g, '').replace(/<[^>]*>/g, '');
}

describe('Cine and 4D controls', () => {
  beforeEach(() => {
    useViewerStore.setState({ files: [], currentFileId: null, currentVariableName: null, result: null });
  });

  it('computes looping, non-looping and terminal playback steps', () => {
    expect(nextCineIndex(0, 3, true)).toBe(1);
    expect(nextCineIndex(2, 3, true)).toBe(0);
    expect(nextCineIndex(2, 3, false)).toBeNull();
    expect(nextCineIndex(0, 1, false)).toBeNull();
  });

  it('renders Frame controls, Cine dimension selector and NHWC status only for multi-frame data', () => {
    selectVariable([2, 2, 2, 3], Float64Array.from({ length: 24 }, (_, index) => index));
    const parameters = renderToStaticMarkup(createElement(ParameterPanel));
    const cine = renderToStaticMarkup(createElement(CineMode));
    const status = textContent(renderToStaticMarkup(createElement(StatusBar)));
    expect(parameters).toContain('Frame / Batch 索引');
    expect(parameters).toContain('Frame / Batch 滑块');
    expect(parameters).toContain('Shift+← / → 逐帧切换');
    expect(cine).toContain('id="cine-dimension"');
    expect(cine).toContain('value="FRAME"');
    expect(textContent(cine)).toContain('3 bands');
    expect(status).toContain('NHWC');
    expect(status).toContain('Frame 0 / 2');
  });

  it('preserves the 3D single-dimension Cine UI and hides Frame controls', () => {
    selectVariable([2, 2, 3], Float64Array.from({ length: 12 }, (_, index) => index));
    const parameters = renderToStaticMarkup(createElement(ParameterPanel));
    const cine = renderToStaticMarkup(createElement(CineMode));
    const status = textContent(renderToStaticMarkup(createElement(StatusBar)));
    expect(parameters).not.toContain('Frame / Batch 索引');
    expect(cine).not.toContain('id="cine-dimension"');
    expect(textContent(cine)).toContain('3 bands');
    expect(cine).not.toContain('Shift+←');
    expect(status).toContain('HWC');
    expect(status).not.toContain('Frame 0 /');
  });
});
