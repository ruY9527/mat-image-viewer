import { useEffect, useRef, useState } from 'react';
import { Download, Film, X } from 'lucide-react';
import { exportCurrentImage } from '../core/exporters';
import { drawGifLabel, encodeGifAsync, type GifFrame } from '../core/gifEncoder';
import { processImage, renderToRgba } from '../core/imageProcessor';
import { composeInsetsRgba } from '../core/insetComposer';
import { ensureVariableLoaded } from '../core/matReader';
import { useViewerStore } from '../store/viewerStore';
import { downloadBlob } from '../utils/download';

type ImageFormat = 'png' | 'jpeg' | 'webp';
type ExportTab = 'image' | 'gif';

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const result = useViewerStore((state) => state.result);
  const settings = useViewerStore((state) => state.settings);
  const insets = useViewerStore((state) => state.insets);
  const insetsEnabled = useViewerStore((state) => state.insetsEnabled);
  const file = useViewerStore((state) => state.files.find((item) => item.id === state.currentFileId));
  const variableName = useViewerStore((state) => state.currentVariableName);
  const [tab, setTab] = useState<ExportTab>('image');
  const [format, setFormat] = useState<ImageFormat>('png');
  const [gifDim, setGifDim] = useState<'band' | 'frame'>('band');
  const [fps, setFps] = useState(8);
  const [step, setStep] = useState(1);
  const [maxEdge, setMaxEdge] = useState(512);
  const [watermark, setWatermark] = useState(true);
  const [progress, setProgress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const canBandGif = (result?.view.channels ?? 1) > 1;
  const canFrameGif = (result?.frames ?? 1) > 1;
  const canGif = canBandGif || canFrameGif;

  useEffect(() => {
    if (!canBandGif && canFrameGif) setGifDim('frame');
  }, [canBandGif, canFrameGif]);

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (busy) abortRef.current?.abort();
        else onClose();
      }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [busy, onClose]);

  const exportImage = async () => {
    if (!result) return;
    setBusy(true);
    setError(null);
    try {
      const exported = await exportCurrentImage(
        { name: file?.name ?? 'image.mat' },
        { name: variableName ?? 'variable' },
        result,
        settings,
        format,
      );
      downloadBlob(exported.blob, exported.filename);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const exportGif = async () => {
    if (!result || !file || !variableName) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError(null);
    setProgress('准备帧序列…');
    try {
      const variable = file.variables.find((item) => item.name === variableName);
      if (!variable) throw new Error('当前变量不存在，请重新选择变量。');
      const loaded = await ensureVariableLoaded(variable);
      const total = gifDim === 'frame' ? result.frames : result.view.channels;
      const stride = Math.max(1, Math.min(50, Math.round(step)));
      const frames: GifFrame[] = [];
      for (let index = 0; index < total; index += stride) {
        if (controller.signal.aborted) throw new Error('GIF 导出已取消。');
        const frameSettings = gifDim === 'frame'
          ? { ...settings, frame_index: index }
          : { ...settings, band_index: index, display_mode: 'SINGLE_BAND' as const };
        const rendered = processImage(loaded, frameSettings);
        const rgba = renderToRgba(rendered, settings.colormap);
        const composed = insetsEnabled && insets.length > 0
          ? new Uint8ClampedArray(composeInsetsRgba(rgba, rendered.raster.width, rendered.raster.height, insets, rendered.sourceWidth, rendered.sourceHeight))
          : new Uint8ClampedArray(rgba);
        let width = rendered.raster.width;
        let height = rendered.raster.height;
        let pixels = composed;
        if (Math.max(width, height) > maxEdge && typeof document !== 'undefined') {
          const scale = maxEdge / Math.max(width, height);
          const nextW = Math.max(1, Math.round(width * scale));
          const nextH = Math.max(1, Math.round(height * scale));
          const srcCanvas = document.createElement('canvas');
          srcCanvas.width = width;
          srcCanvas.height = height;
          srcCanvas.getContext('2d')?.putImageData(new ImageData(pixels, width, height), 0, 0);
          const dstCanvas = document.createElement('canvas');
          dstCanvas.width = nextW;
          dstCanvas.height = nextH;
          const ctx = dstCanvas.getContext('2d');
          ctx?.drawImage(srcCanvas, 0, 0, nextW, nextH);
          pixels = ctx?.getImageData(0, 0, nextW, nextH).data ?? pixels;
          width = nextW;
          height = nextH;
        }
        if (watermark) {
          const label = gifDim === 'frame' ? `FRAME ${index + 1}/${total}` : `BAND ${index + 1}/${total}`;
          drawGifLabel(pixels, width, height, label);
        }
        frames.push({ data: pixels, width, height, channels: 4 });
      }
      const bytes = await encodeGifAsync(frames, {
        fps,
        signal: controller.signal,
        onProgress: (done, count) => setProgress(`编码 ${done}/${count} 帧…`),
      });
      const stem = `${file.name.replace(/\.[^.]+$/, '')}_${variableName.replace(/[\\/]/g, '_')}`;
      const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'image/gif' });
      downloadBlob(blob, `${stem}_${gifDim}.gif`);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      abortRef.current = null;
      setBusy(false);
      setProgress('');
    }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <div className="dialog-header">
          <h2 id="export-title">{tab === 'image' ? '导出当前图像' : '导出 GIF 动图'}</h2>
          <button className="icon-button" onClick={busy ? () => abortRef.current?.abort() : onClose} aria-label="关闭导出"><X size={16} /></button>
        </div>
        <div className="segmented" role="tablist" aria-label="导出类型" style={{ marginBottom: 12 }}>
          <button type="button" role="tab" aria-selected={tab === 'image'} className={tab === 'image' ? 'is-active' : ''} onClick={() => setTab('image')} disabled={busy}>静态图像</button>
          <button type="button" role="tab" aria-selected={tab === 'gif'} className={tab === 'gif' ? 'is-active' : ''} onClick={() => setTab('gif')} disabled={busy || !canGif}>GIF 动图</button>
        </div>
        {tab === 'image' ? (
          <>
            <p className="muted">导出当前变量、波段、归一化、Colormap 与 Resize 后的可见栅格。</p>
            <div className="field"><label htmlFor="export-format">图像格式</label><select id="export-format" value={format} onChange={(event) => setFormat(event.target.value as ImageFormat)} disabled={busy}>
              <option value="png">PNG · 无损</option><option value="jpeg">JPEG · 通用</option><option value="webp">WebP · 高压缩</option>
            </select></div>
          </>
        ) : (
          <>
            <div className="field"><label htmlFor="gif-dim">动画维度</label><select id="gif-dim" value={gifDim} onChange={(event) => setGifDim(event.target.value as 'band' | 'frame')} disabled={busy}>
              {canBandGif && <option value="band">波段 (Band · {result?.view.channels ?? 0})</option>}
              {canFrameGif && <option value="frame">帧 (Frame · {result?.frames ?? 0})</option>}
            </select></div>
            <div className="field-row">
              <div className="field"><label htmlFor="gif-fps">FPS</label><input id="gif-fps" type="number" min={2} max={20} value={fps} onChange={(e) => setFps(Number(e.target.value) || 8)} disabled={busy} /></div>
              <div className="field"><label htmlFor="gif-step">步长</label><input id="gif-step" type="number" min={1} max={50} value={step} onChange={(e) => setStep(Number(e.target.value) || 1)} disabled={busy} /></div>
              <div className="field"><label htmlFor="gif-edge">最大边长</label><input id="gif-edge" type="number" min={64} max={2048} step={64} value={maxEdge} onChange={(e) => setMaxEdge(Number(e.target.value) || 512)} disabled={busy} /></div>
            </div>
            <label className="checkbox-row"><input type="checkbox" checked={watermark} onChange={(e) => setWatermark(e.target.checked)} disabled={busy} /><span>叠加角标水印（Band / Frame 序号）</span></label>
            {progress && <p className="muted" role="status">{progress}</p>}
          </>
        )}
        {error && <p role="alert" className="status-error">{error}</p>}
        <div className="dialog-actions">
          <button className="button button-secondary" onClick={busy ? () => abortRef.current?.abort() : onClose}>{busy ? '取消导出' : '取消'}</button>
          {tab === 'image' ? (
            <button className="button button-primary" autoFocus onClick={() => void exportImage()} disabled={!result || busy}><Download size={15} />{busy ? '正在导出…' : '下载图像'}</button>
          ) : (
            <button className="button button-primary" autoFocus onClick={() => void exportGif()} disabled={!result || !canGif || busy}><Film size={15} />{busy ? '正在生成…' : '生成 GIF'}</button>
          )}
        </div>
      </section>
    </div>
  );
}
