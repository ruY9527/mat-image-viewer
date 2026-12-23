import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { FolderOpen, Move } from 'lucide-react';
import { renderToRgba } from '../core/imageProcessor';
import { composeInsetsRgba } from '../core/insetComposer';
import { useViewerStore } from '../store/viewerStore';
import { createFitGate, displayTargetKey } from '../utils/fitGate';

export interface ImageViewerHandle {
  fit: () => void;
  actualSize: () => void;
  zoom: (factor: number) => void;
}

interface ViewTransform { scale: number; x: number; y: number }

export const ImageViewer = forwardRef<ImageViewerHandle, { onOpen: () => void }>(function ImageViewer({ onOpen }, forwardedRef) {
  const result = useViewerStore((state) => state.result);
  const colormap = useViewerStore((state) => state.settings.colormap);
  const currentFileId = useViewerStore((state) => state.currentFileId);
  const currentVariableName = useViewerStore((state) => state.currentVariableName);
  const loading = useViewerStore((state) => state.loading);
  const inspectPixel = useViewerStore((state) => state.inspectPixel);
  const requestSpectrum = useViewerStore((state) => state.requestSpectrum);
  const requestRoi = useViewerStore((state) => state.requestRoi);
  const roiRects = useViewerStore((state) => state.roiRects);
  const activeTool = useViewerStore((state) => state.activeTool);
  const insets = useViewerStore((state) => state.insets);
  const insetsEnabled = useViewerStore((state) => state.insetsEnabled);
  const addInset = useViewerStore((state) => state.addInset);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceRef = useRef<HTMLCanvasElement | null>(null);
  const transformRef = useRef<ViewTransform>({ scale: 1, x: 0, y: 0 });
  const pointerRef = useRef<{ id: number; startX: number; startY: number; lastX: number; lastY: number; moved: boolean } | null>(null);
  const roiDragRef = useRef<{ id: number; x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [roiPreview, setRoiPreview] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  /** BUG-05：记录已经自动 Fit 过的显示目标，避免每次设置微调都重置视图。 */
  const fitGateRef = useRef(createFitGate());
  const [zoomLabel, setZoomLabel] = useState(100);
  const [dragging, setDragging] = useState(false);
  const [hovering, setHovering] = useState(false);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const source = sourceRef.current;
    if (!canvas || !container) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(container.clientWidth * ratio));
    const height = Math.max(1, Math.round(container.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, container.clientWidth, container.clientHeight);
    if (!source || !result) return;
    const { scale, x, y } = transformRef.current;
    // BUG-07：放大时保持像素边界清晰，缩小时平滑抗锯齿，避免缩小出现摩尔纹。
    context.imageSmoothingEnabled = scale < 1;
    context.imageSmoothingQuality = 'high';
    context.translate(x, y);
    context.scale(scale, scale);
    context.drawImage(source, 0, 0);

    // ROI 矩形使用原始像元坐标保存；按半像素中心模型反算回渲染画布坐标。
    const rects = [
      ...roiRects.map((rect) => ({ ...rect })),
      ...(roiPreview ? [{
        id: 'preview', color: '#f43f5e', x0: roiPreview.x0, y0: roiPreview.y0,
        x1: roiPreview.x1, y1: roiPreview.y1,
      }] : []),
    ];
    if (rects.length > 0) {
      const toDisplayX = (value: number) => (
        (value + 0.5) * result.raster.width / result.sourceWidth - 0.5
      );
      const toDisplayY = (value: number) => (
        (value + 0.5) * result.raster.height / result.sourceHeight - 0.5
      );
      context.lineWidth = Math.max(1 / scale, 0.5);
      for (const rect of rects) {
        const left = toDisplayX(Math.min(rect.x0, rect.x1));
        const top = toDisplayY(Math.min(rect.y0, rect.y1));
        const right = toDisplayX(Math.max(rect.x0, rect.x1)) + 1;
        const bottom = toDisplayY(Math.max(rect.y0, rect.y1)) + 1;
        context.strokeStyle = rect.color;
        context.fillStyle = `${rect.color}22`;
        context.fillRect(left, top, right - left, bottom - top);
        context.strokeRect(left, top, right - left, bottom - top);
      }
    }
  }, [result, roiRects, roiPreview]);

  const updateTransform = useCallback((next: ViewTransform) => {
    transformRef.current = next;
    setZoomLabel(Math.round(next.scale * 100));
    draw();
  }, [draw]);

  const fit = useCallback(() => {
    const container = containerRef.current;
    if (!container || !result) return;
    const scale = Math.max(0.01, Math.min(
      (container.clientWidth - 32) / result.raster.width,
      (container.clientHeight - 32) / result.raster.height,
    ));
    updateTransform({
      scale,
      x: (container.clientWidth - result.raster.width * scale) / 2,
      y: (container.clientHeight - result.raster.height * scale) / 2,
    });
  }, [result, updateTransform]);

  const actualSize = useCallback(() => {
    const container = containerRef.current;
    if (!container || !result) return;
    updateTransform({
      scale: 1,
      x: (container.clientWidth - result.raster.width) / 2,
      y: (container.clientHeight - result.raster.height) / 2,
    });
  }, [result, updateTransform]);

  const zoomAt = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !result) return;
    const bounds = canvas.getBoundingClientRect();
    const centerX = clientX === undefined ? bounds.width / 2 : clientX - bounds.left;
    const centerY = clientY === undefined ? bounds.height / 2 : clientY - bounds.top;
    const previous = transformRef.current;
    const scale = Math.max(0.02, Math.min(64, previous.scale * factor));
    const applied = scale / previous.scale;
    updateTransform({
      scale,
      x: centerX - (centerX - previous.x) * applied,
      y: centerY - (centerY - previous.y) * applied,
    });
  }, [result, updateTransform]);

  useImperativeHandle(forwardedRef, () => ({ fit, actualSize, zoom: zoomAt }), [fit, actualSize, zoomAt]);

  useEffect(() => {
    if (!result) {
      sourceRef.current = null;
      draw();
      return;
    }
    const source = sourceRef.current ?? document.createElement('canvas');
    source.width = result.raster.width;
    source.height = result.raster.height;
    const context = source.getContext('2d');
    if (!context) return;
    const rgba = renderToRgba(result, colormap);
    const composed = insetsEnabled && insets.length > 0
      ? composeInsetsRgba(rgba, result.raster.width, result.raster.height, insets, result.sourceWidth, result.sourceHeight)
      : rgba;
    context.putImageData(new ImageData(new Uint8ClampedArray(composed), result.raster.width, result.raster.height), 0, 0);
    sourceRef.current = source;
    draw();
  }, [result, colormap, insets, insetsEnabled, draw]);

  const fitRef = useRef(fit);
  useEffect(() => { fitRef.current = fit; }, [fit]);
  // BUG-05：只在「文件 + 变量 + 渲染源尺寸」这个显示目标真正变化时 Fit 一次。
  // 之前只依赖 file/variable，result 尚未就绪时那次渲染等于空跑，之后就再也不 Fit 了；
  // 而直接依赖 result 又会让每次参数微调都重置视图。
  useEffect(() => {
    const key = displayTargetKey(currentFileId, currentVariableName, result?.sourceWidth, result?.sourceHeight);
    if (!fitGateRef.current.shouldFit(key)) return;
    fitRef.current();
  }, [currentFileId, currentVariableName, result]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => draw());
    observer.observe(container);
    return () => observer.disconnect();
  }, [draw]);

  /** 把指针/鼠标事件的客户端坐标反算成渲染画布上的显示坐标。 */
  const displayPoint = (event: { clientX: number; clientY: number; currentTarget: HTMLCanvasElement }) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const transform = transformRef.current;
    return {
      x: Math.floor((event.clientX - bounds.left - transform.x) / transform.scale),
      y: Math.floor((event.clientY - bounds.top - transform.y) / transform.scale),
    };
  };

  if (!result) {
    return (
      <main className="image-stage empty-stage">
        <div className="empty-card">
          <span className="empty-icon"><FolderOpen size={30} /></span>
          <h2>在浏览器中打开科研图像</h2>
          <p>MAT v5/v7.3 · NPY/NPZ · HDF5 · TIFF · ENVI · 数据不会离开此设备</p>
          <button className="button button-primary" onClick={onOpen}><FolderOpen size={16} />选择数据文件</button>
          {loading && <span role="status">正在本地解析…</span>}
        </div>
      </main>
    );
  }

  return (
    <main ref={containerRef} className={`image-stage ${dragging ? 'is-dragging' : ''}`}>
      <canvas
        ref={canvasRef}
        className="image-canvas"
        aria-label={`MAT 图像 ${currentVariableName ?? ''}，悬停或点击检查像素，右键取光谱，Shift 拖拽框选 ROI，拖动平移，滚轮缩放，双击适应窗口`}
        tabIndex={0}
        onWheel={(event) => { event.preventDefault(); zoomAt(event.deltaY < 0 ? 1.15 : 1 / 1.15, event.clientX, event.clientY); }}
        onDoubleClick={fit}
        onContextMenu={(event) => {
          // BUG-06：右键直接对该原始像元取光谱，阻止浏览器默认菜单。
          event.preventDefault();
          const point = displayPoint(event);
          requestSpectrum(point.x, point.y);
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          if (event.shiftKey || activeTool === 'inset') {
            const point = displayPoint(event);
            roiDragRef.current = { id: event.pointerId, x0: point.x, y0: point.y, x1: point.x, y1: point.y };
            setRoiPreview({ x0: point.x, y0: point.y, x1: point.x, y1: point.y });
            return;
          }
          pointerRef.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY, moved: false };
          setDragging(true);
        }}
        onPointerMove={(event) => {
          const roiDrag = roiDragRef.current;
          if (roiDrag && roiDrag.id === event.pointerId) {
            const point = displayPoint(event);
            roiDrag.x1 = point.x;
            roiDrag.y1 = point.y;
            setRoiPreview({ x0: roiDrag.x0, y0: roiDrag.y0, x1: point.x, y1: point.y });
            return;
          }
          const pointer = pointerRef.current;
          if (!pointer || pointer.id !== event.pointerId) {
            // BUG-06：非拖拽状态下悬停实时更新像素探针。
            const hovered = displayPoint(event);
            inspectPixel(hovered.x, hovered.y);
            if (!hovering) setHovering(true);
            return;
          }
          const dx = event.clientX - pointer.lastX;
          const dy = event.clientY - pointer.lastY;
          if (Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > 3) pointer.moved = true;
          pointer.lastX = event.clientX;
          pointer.lastY = event.clientY;
          const current = transformRef.current;
          updateTransform({ ...current, x: current.x + dx, y: current.y + dy });
        }}
        onPointerLeave={() => {
          // 悬停只影响光标样式，探针保留最后一个像元：
          // 鼠标移到工具栏点“加点 / 复制”时若清空，后续操作就失去了定位目标。
          setHovering(false);
        }}
        onPointerUp={(event) => {
          const roiDrag = roiDragRef.current;
          if (roiDrag && roiDrag.id === event.pointerId) {
            if (activeTool === 'inset' && result) {
              const toSrcX = (v: number) => Math.max(0, Math.min(result.sourceWidth - 1, Math.floor((v + 0.5) * result.sourceWidth / result.raster.width - 0.5)));
              const toSrcY = (v: number) => Math.max(0, Math.min(result.sourceHeight - 1, Math.floor((v + 0.5) * result.sourceHeight / result.raster.height - 0.5)));
              addInset({
                x0: toSrcX(roiDrag.x0),
                y0: toSrcY(roiDrag.y0),
                x1: toSrcX(roiDrag.x1),
                y1: toSrcY(roiDrag.y1),
              });
            } else {
              requestRoi(roiDrag.x0, roiDrag.y0, roiDrag.x1, roiDrag.y1);
            }
            roiDragRef.current = null;
            setRoiPreview(null);
            event.currentTarget.releasePointerCapture(event.pointerId);
            return;
          }
          const pointer = pointerRef.current;
          if (!pointer || pointer.id !== event.pointerId) return;
          if (!pointer.moved) {
            const point = displayPoint(event);
            inspectPixel(point.x, point.y);
          }
          pointerRef.current = null;
          setDragging(false);
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          pointerRef.current = null;
          roiDragRef.current = null;
          setRoiPreview(null);
          setDragging(false);
        }}
      />
      <div className="viewport-hint"><Move size={13} />{activeTool === 'inset' ? '放大框模式：拖拽矩形添加局部放大画中画（最多 2 个）' : '拖动平移 · 滚轮缩放 · 双击 Fit · 右键取谱 · Shift 拖拽框选 ROI'}{hovering && activeTool !== 'inset' && ' · 悬停实时取像元'}</div>
      <output className="zoom-badge" aria-label="当前缩放">{zoomLabel}%</output>
      {loading && <div className="loading-overlay" role="status"><span className="spinner" />正在读取变量…</div>}
    </main>
  );
});
