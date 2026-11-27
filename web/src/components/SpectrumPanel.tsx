import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Plus, Trash2, X } from 'lucide-react';
import { canvasToBlob, spectrumChartToCanvas, spectrumCsv, type SpectrumPoint } from '../core/exporters';
import { useViewerStore } from '../store/viewerStore';
import { downloadBlob, downloadText } from '../utils/download';

const COLORS = ['#55c2b1', '#ff9e64', '#78a9ff', '#e879b9', '#e7d46b', '#ad8cff', '#73d2de', '#f28b82'];

export function SpectrumPanel({ onClose }: { onClose: () => void }) {
  const result = useViewerStore((state) => state.result);
  const pixel = useViewerStore((state) => state.pixel);
  const variableName = useViewerStore((state) => state.currentVariableName);
  const spectrumRequest = useViewerStore((state) => state.spectrumRequest);
  const [points, setPoints] = useState<SpectrumPoint[]>([]);
  const [error, setError] = useState<string | null>(null);
  const chartHost = useRef<HTMLDivElement>(null);
  const consumedToken = useRef(0);

  useEffect(() => setPoints([]), [result?.view]);

  /** 把某个原始像元的全波段值追加为一条曲线；重复像元给出可读提示。 */
  const appendPoint = useCallback((sourceX: number, sourceY: number): void => {
    if (!result) return;
    const id = `${sourceX}:${sourceY}`;
    if (points.some((point) => point.id === id)) {
      setError('该原始像素已在对比列表中。');
      return;
    }
    const values = Array.from({ length: result.view.channels }, (_, band) =>
      result.view.sample(sourceY, sourceX, band));
    setPoints((current) => [...current, {
      id, label: `P${current.length + 1}`, x: sourceX, y: sourceY, values,
      color: COLORS[current.length % COLORS.length],
    }]);
    setError(null);
  }, [points, result]);

  // BUG-06：画布右键取谱后，面板消费这次请求并自动追加采样点。
  useEffect(() => {
    if (!spectrumRequest || spectrumRequest.token === consumedToken.current) return;
    consumedToken.current = spectrumRequest.token;
    appendPoint(spectrumRequest.x, spectrumRequest.y);
  }, [appendPoint, spectrumRequest]);
  useEffect(() => {
    const host = chartHost.current;
    if (!host) return;
    host.replaceChildren();
    if (points.length === 0) {
      const placeholder = document.createElement('p');
      placeholder.className = 'muted';
      placeholder.textContent = '光谱图将在这里显示';
      host.appendChild(placeholder);
      setError(null);
      return;
    }
    try {
      const canvas = spectrumChartToCanvas(points, 900, 420);
      canvas.className = 'spectrum-chart';
      canvas.setAttribute('aria-label', '多像素点光谱曲线');
      host.appendChild(canvas);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [points]);

  const addPoint = () => {
    if (!pixel) return;
    appendPoint(pixel.x, pixel.y);
  };

  const exportPng = async () => {
    try {
      const blob = await canvasToBlob(spectrumChartToCanvas(points, 1200, 560), 'png');
      downloadBlob(blob, 'spectrum.png');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  return (
    <section className="spectrum-panel" aria-labelledby="spectrum-title">
      <div className="spectrum-header">
        <div><h2 id="spectrum-title">多点光谱对比</h2><span>{variableName ?? '未选择变量'} · 原始像元全波段</span></div>
        <div className="toolbar-group">
          <button className="icon-button" disabled={!result || !pixel} onClick={addPoint} title="添加当前像素"><Plus size={14} /><span>加点</span></button>
          <button className="icon-button" disabled={points.length === 0} onClick={() => {
            downloadText(spectrumCsv(points), 'spectrum.csv', 'text/csv;charset=utf-8');
          }} title="导出 CSV"><Download size={14} />CSV</button>
          <button className="icon-button" disabled={points.length === 0} onClick={() => void exportPng()} title="导出光谱 PNG"><Download size={14} />PNG</button>
          <button className="icon-button" disabled={points.length === 0} onClick={() => setPoints([])} title="清空采样点" aria-label="清空采样点"><Trash2 size={14} /></button>
          <button className="icon-button" onClick={onClose} aria-label="关闭光谱面板"><X size={14} /></button>
        </div>
      </div>
      {error && <div className="spectrum-error" role="alert">{error}<button onClick={() => setError(null)} aria-label="关闭光谱错误"><X size={12} /></button></div>}
      <div className="spectrum-content">
        <div className="spectrum-points">
          {points.length === 0 ? <p className="muted">点击图像定位，再按“加点”保存光谱。不同变量分别采样。</p> : points.map((point) => (
            <div className="spectrum-point" key={point.id}>
              <span className="spectrum-swatch" style={{ background: point.color }} />
              <strong>{point.label}</strong><span>({point.x}, {point.y})</span><small>{point.values.length} bands</small>
              <button className="icon-button" onClick={() => setPoints((current) => current.filter((item) => item.id !== point.id))} aria-label={`删除 ${point.label}`}><Trash2 size={12} /></button>
            </div>
          ))}
          {points.length > 0 && <button className="button button-secondary" disabled={!pixel} onClick={addPoint}><Plus size={13} />添加当前像素</button>}
        </div>
        <div ref={chartHost} className="spectrum-chart-host" />
      </div>
    </section>
  );
}
