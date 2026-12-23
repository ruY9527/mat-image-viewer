import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { renderToRgba } from '../core/imageProcessor';
import { composeInsetsRgba, type InsetBox } from '../core/insetComposer';
import { computeDiffRaster } from '../core/compareMetrics';
import type { RasterPlane } from '../core/resizer';
import type { RenderResult } from '../core/imageProcessor';
import { useViewerStore } from '../store/viewerStore';

export interface CompareViewerHandle {
  fit: () => void;
  zoom: (factor: number) => void;
}

interface Transform { scale: number; x: number; y: number }

/** 从原始 HWC 视图提取单波段有限值范围，用于共享色阶。 */
function viewRange(result: RenderResult): [number, number] | null {
  const view = result.view;
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (let y = 0; y < view.height; y += 1) {
    for (let x = 0; x < view.width; x += 1) {
      for (let channel = 0; channel < view.channels; channel += 1) {
        const value = view.sample(y, x, channel);
        if (Number.isFinite(value)) { lo = Math.min(lo, value); hi = Math.max(hi, value); }
      }
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  return hi - lo < 1e-12 ? [lo - 0.5, hi + 0.5] : [lo, hi];
}

/** 用参考图的物理区间重新拉伸 B 图，实现「以 A 为基准」的共享色阶。 */
function sharedRaster(result: RenderResult, range: [number, number]): RasterPlane {
  const { raster, view } = result;
  const [lo, hi] = range;
  const span = hi - lo;
  const data = new Float64Array(raster.data.length);
  for (let index = 0; index < data.length; index += 1) {
    const raw = index < view.width * view.height
      ? view.sample(Math.floor(index / view.width), index % view.width, 0)
      : (raster.data[index] as number);
    const value = Number.isFinite(raw) ? (raw - lo) / span : 0;
    data[index] = Math.max(0, Math.min(1, value));
  }
  return { data, width: raster.width, height: raster.height, channels: 1 };
}

function rasterToCanvas(
  result: RenderResult,
  colormap: string,
  range?: [number, number] | null,
  insets?: InsetBox[],
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const raster = range && result.raster.channels === 1 && result.view.channels >= 1
    ? sharedRaster(result, range)
    : result.raster;
  const canvas = document.createElement('canvas');
  canvas.width = raster.width;
  canvas.height = raster.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const rgba = renderToRgba({ ...result, raster }, colormap);
  const composed = insets && insets.length > 0
    ? composeInsetsRgba(rgba, raster.width, raster.height, insets, result.sourceWidth, result.sourceHeight)
    : rgba;
  context.putImageData(
    new ImageData(new Uint8ClampedArray(composed), raster.width, raster.height),
    0,
    0,
  );
  return canvas;
}

function diffCanvas(a: RenderResult, b: RenderResult, gain: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = a.view.width * a.view.height;
  const sample = (result: RenderResult, channel: number): Float64Array => {
    const data = new Float64Array(size);
    for (let y = 0; y < a.view.height; y += 1) {
      for (let x = 0; x < a.view.width; x += 1) {
        data[y * a.view.width + x] = result.view.sample(y, x, channel);
      }
    }
    return data;
  };
  const channels = Math.min(a.view.channels, b.view.channels);
  const diff = new Float64Array(size);
  for (let channel = 0; channel < channels; channel += 1) {
    const av = sample(a, channel);
    const bv = sample(b, channel);
    const channelDiff = computeDiffRaster(av, bv, gain);
    for (let index = 0; index < size; index += 1) diff[index] += channelDiff[index] / channels;
  }
  const raster: RasterPlane = {
    data: diff,
    width: a.view.width,
    height: a.view.height,
    channels: 1,
  };
  const canvas = document.createElement('canvas');
  canvas.width = raster.width;
  canvas.height = raster.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.putImageData(
    new ImageData(renderToRgba({ ...a, raster }, 'inferno'), raster.width, raster.height),
    0,
    0,
  );
  return canvas;
}

export const CompareViewer = forwardRef<CompareViewerHandle>(function CompareViewer(_props, ref) {
  const result = useViewerStore((state) => state.result);
  const compare = useViewerStore((state) => state.compare);
  const colormap = useViewerStore((state) => state.settings.colormap);
  const insets = useViewerStore((state) => state.insets);
  const insetsEnabled = useViewerStore((state) => state.insetsEnabled);
  const inspectPixel = useViewerStore((state) => state.inspectPixel);
  const updateCompareOptions = useViewerStore((state) => state.updateCompareOptions);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourcesRef = useRef<{ a: HTMLCanvasElement | null; b: HTMLCanvasElement | null }>({ a: null, b: null });
  const transformRef = useRef<Transform>({ scale: 1, x: 0, y: 0 });
  const pointerRef = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const dividerRef = useRef(false);
  const hoverRef = useRef<{ x: number; y: number } | null>(null);
  const [zoomLabel, setZoomLabel] = useState(100);
  const [probe, setProbe] = useState<string>('');

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(container.clientWidth * ratio));
    canvas.height = Math.max(1, Math.round(container.clientHeight * ratio));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const width = container.clientWidth;
    const height = container.clientHeight;
    context.clearRect(0, 0, width, height);
    if (!result || !compare.secondaryResult) return;
    const { scale, x, y } = transformRef.current;
    context.save();
    context.translate(x, y);
    context.scale(scale, scale);
    const sourceA = sourcesRef.current.a;
    const sourceB = sourcesRef.current.b;
    if (!sourceA || !sourceB) { context.restore(); return; }

    const drawCrosshair = (offsetX: number) => {
      const point = hoverRef.current;
      if (!point) return;
      context.save();
      context.strokeStyle = '#f43f5e';
      context.lineWidth = 1 / scale;
      context.beginPath();
      context.moveTo(point.x + offsetX - 8 / scale, point.y);
      context.lineTo(point.x + offsetX + 8 / scale, point.y);
      context.moveTo(point.x + offsetX, point.y - 8 / scale);
      context.lineTo(point.x + offsetX, point.y + 8 / scale);
      context.stroke();
      context.restore();
    };

    if (compare.mode === 'SIDE_BY_SIDE') {
      context.drawImage(sourceA, 0, 0);
      context.save();
      context.translate(sourceA.width, 0);
      context.drawImage(sourceB, 0, 0);
      context.restore();
      drawCrosshair(0);
      drawCrosshair(sourceA.width);
    } else if (compare.mode === 'SWIPE') {
      context.drawImage(sourceA, 0, 0);
      const split = Math.max(0, Math.min(sourceA.width, sourceA.width * compare.splitRatio));
      context.save();
      context.beginPath();
      context.rect(split, 0, sourceA.width - split, sourceA.height);
      context.clip();
      context.drawImage(sourceB, 0, 0);
      context.restore();
      context.save();
      context.strokeStyle = '#ffffff';
      context.lineWidth = 2 / scale;
      context.beginPath();
      context.moveTo(split, 0);
      context.lineTo(split, sourceA.height);
      context.stroke();
      context.restore();
      drawCrosshair(0);
    } else {
      context.drawImage(sourceB, 0, 0);
    }
    context.restore();
  }, [result, compare.mode, compare.secondaryResult, compare.splitRatio, compare.sharedScale, colormap]);

  const updateTransform = useCallback((next: Transform) => {
    transformRef.current = next;
    setZoomLabel(Math.round(next.scale * 100));
    draw();
  }, [draw]);

  const fit = useCallback(() => {
    const container = containerRef.current;
    if (!container || !result || !compare.secondaryResult) return;
    const width = result.view.width * (compare.mode === 'SIDE_BY_SIDE' ? 2 : 1);
    const height = result.view.height;
    const scale = Math.max(0.01, Math.min(
      (container.clientWidth - 24) / width,
      (container.clientHeight - 24) / height,
    ));
    updateTransform({
      scale,
      x: (container.clientWidth - width * scale) / 2,
      y: (container.clientHeight - height * scale) / 2,
    });
  }, [result, compare.secondaryResult, compare.mode, updateTransform]);

  const zoomAt = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const bounds = canvas.getBoundingClientRect();
    const cx = clientX === undefined ? bounds.width / 2 : clientX - bounds.left;
    const cy = clientY === undefined ? bounds.height / 2 : clientY - bounds.top;
    const previous = transformRef.current;
    const scale = Math.max(0.02, Math.min(32, previous.scale * factor));
    const applied = scale / previous.scale;
    updateTransform({
      scale,
      x: cx - (cx - previous.x) * applied,
      y: cy - (cy - previous.y) * applied,
    });
  }, [updateTransform]);

  useImperativeHandle(ref, () => ({ fit, zoom: zoomAt }), [fit, zoomAt]);

  useEffect(() => {
    if (!result || !compare.secondaryResult) return;
    const range = compare.sharedScale ? viewRange(result) : null;
    const activeInsets = insetsEnabled && insets.length > 0 ? insets : undefined;
    sourcesRef.current = {
      a: rasterToCanvas(result, colormap, null, activeInsets),
      b: compare.mode === 'DIFF'
        ? diffCanvas(result, compare.secondaryResult, compare.diffGain)
        : rasterToCanvas(compare.secondaryResult, colormap, range, activeInsets),
    };
    draw();
  }, [result, compare.secondaryResult, compare.mode, compare.sharedScale, compare.diffGain, colormap, insets, insetsEnabled, draw]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => draw());
    observer.observe(container);
    return () => observer.disconnect();
  }, [draw]);

  const displayPoint = (event: { clientX: number; clientY: number; currentTarget: HTMLCanvasElement }) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const transform = transformRef.current;
    return {
      x: Math.floor((event.clientX - bounds.left - transform.x) / transform.scale),
      y: Math.floor((event.clientY - bounds.top - transform.y) / transform.scale),
    };
  };

  if (!result || !compare.secondaryResult) {
    return (
      <main className="image-stage empty-stage">
        <div className="empty-card">
          <h2>请在对比面板选择 B 图</h2>
          <p>支持同文件不同变量，或不同文件的变量</p>
        </div>
      </main>
    );
  }

  const primary = result;
  const secondary = compare.secondaryResult;

  return (
    <main ref={containerRef} className="image-stage compare-stage">
      <canvas
        ref={canvasRef}
        className="image-canvas"
        aria-label="双图对比视图：并排联动、卷帘或残差热力图"
        tabIndex={0}
        onWheel={(event) => { event.preventDefault(); zoomAt(event.deltaY < 0 ? 1.15 : 1 / 1.15, event.clientX, event.clientY); }}
        onDoubleClick={fit}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          const splitX = transformRef.current.x
            + result.view.width * compare.splitRatio * transformRef.current.scale;
          dividerRef.current = compare.mode === 'SWIPE'
            && Math.abs(event.clientX - bounds.left - splitX) < 12;
          event.currentTarget.setPointerCapture(event.pointerId);
          pointerRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
        }}
        onPointerMove={(event) => {
          const point = displayPoint(event);
          const pointer = pointerRef.current;
          if (pointer && pointer.id === event.pointerId) {
            const dx = event.clientX - pointer.x;
            const dy = event.clientY - pointer.y;
            if (Math.hypot(dx, dy) > 2) pointer.moved = true;
            pointer.x = event.clientX;
            pointer.y = event.clientY;
            if (dividerRef.current && compare.mode === 'SWIPE') {
              const bounds = event.currentTarget.getBoundingClientRect();
              const ratio = (event.clientX - bounds.left - transformRef.current.x)
                / (result.view.width * transformRef.current.scale);
              updateCompareOptions({ splitRatio: Math.max(0, Math.min(1, ratio)) });
              return;
            }
            const current = transformRef.current;
            updateTransform({ ...current, x: current.x + dx, y: current.y + dy });
            return;
          }
          const offset = compare.mode === 'SIDE_BY_SIDE' ? result.view.width : 0;
          const inA = point.x >= 0 && point.x < result.view.width;
          const inB = point.x >= offset && point.x < offset + secondary.view.width;
          if (inA || inB) {
            const localX = inB && !inA ? point.x - offset : point.x;
            hoverRef.current = { x: localX, y: point.y };
            inspectPixel(localX, point.y);
            const av = primary.view.sample(point.y, localX, primary.bandsUsed[0]);
            const bv = secondary.view.sample(point.y, localX, secondary.bandsUsed[0]);
            setProbe(`A=${av.toPrecision(6)}  B=${bv.toPrecision(6)}  |Δ|=${Math.abs(av - bv).toPrecision(6)}`);
            draw();
          }
        }}
        onPointerUp={() => { pointerRef.current = null; dividerRef.current = false; }}
      />
      <div className="compare-overlay">
        <span className="tag">A</span>
        <span className="tag">{compare.mode}</span>
        <span className="tag">{zoomLabel}%</span>
        {probe && <span className="tag">{probe}</span>}
      </div>
    </main>
  );
});
