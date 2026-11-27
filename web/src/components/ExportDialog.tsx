import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { exportCurrentImage } from '../core/exporters';
import { useViewerStore } from '../store/viewerStore';
import { downloadBlob } from '../utils/download';

type ImageFormat = 'png' | 'jpeg' | 'webp';

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const result = useViewerStore((state) => state.result);
  const settings = useViewerStore((state) => state.settings);
  const file = useViewerStore((state) => state.files.find((item) => item.id === state.currentFileId));
  const variableName = useViewerStore((state) => state.currentVariableName);
  const [format, setFormat] = useState<ImageFormat>('png');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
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

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <div className="dialog-header"><h2 id="export-title">导出当前图像</h2><button className="icon-button" onClick={onClose} disabled={busy} aria-label="关闭导出"><X size={16} /></button></div>
        <p className="muted">导出当前变量、波段、归一化、Colormap 与 Resize 后的可见栅格。</p>
        <div className="field"><label htmlFor="export-format">图像格式</label><select id="export-format" value={format} onChange={(event) => setFormat(event.target.value as ImageFormat)} disabled={busy}>
          <option value="png">PNG · 无损</option><option value="jpeg">JPEG · 通用</option><option value="webp">WebP · 高压缩</option>
        </select></div>
        {error && <p role="alert" className="status-error">{error}</p>}
        <div className="dialog-actions"><button className="button button-secondary" onClick={onClose} disabled={busy}>取消</button><button className="button button-primary" autoFocus onClick={() => void exportImage()} disabled={!result || busy}><Download size={15} />{busy ? '正在导出…' : '下载图像'}</button></div>
      </section>
    </div>
  );
}
