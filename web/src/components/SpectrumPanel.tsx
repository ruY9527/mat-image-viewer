import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Plus, Trash2, X } from 'lucide-react';
import { canvasToBlob, spectraChartToCanvas } from '../core/exporters';
import {
  detectWavelengthCandidates,
  extractRoiSpectrum,
  formatSpectraCsv,
  formatSpectraSvg,
} from '../core/spectrumAnalyzer';
import { useViewerStore } from '../store/viewerStore';
import type { SpectrumSeries } from '../core/spectrumAnalyzer';
import { downloadBlob, downloadText } from '../utils/download';

const COLORS = ['#55c2b1', '#ff9e64', '#78a9ff', '#e879b9', '#e7d46b', '#ad8cff', '#73d2de', '#f28b82'];
const MAX_SERIES = 12;

interface SeriesItem extends SpectrumSeries {
  id: string;
  color: string;
  x?: number;
  y?: number;
  rect?: [number, number, number, number];
}

export function SpectrumPanel({ onClose }: { onClose: () => void }) {
  const result = useViewerStore((state) => state.result);
  const pixel = useViewerStore((state) => state.pixel);
  const variableName = useViewerStore((state) => state.currentVariableName);
  const spectrumRequest = useViewerStore((state) => state.spectrumRequest);
  const roiRequest = useViewerStore((state) => state.roiRequest);
  const setRoiRects = useViewerStore((state) => state.setRoiRects);
  const currentFile = useViewerStore((state) => state.files.find(
    (file) => file.id === state.currentFileId,
  ) ?? null);
  const [series, setSeries] = useState<SeriesItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [wavelengthChoice, setWavelengthChoice] = useState(0);
  const consumedPointToken = useRef(0);
  const consumedRoiToken = useRef(0);

  const candidates = useMemo(
    () => currentFile && result
      ? detectWavelengthCandidates(currentFile, result.view.channels)
      : [],
    [currentFile, result?.view],
  );
  useEffect(() => setWavelengthChoice(0), [candidates]);
  const wavelengths = wavelengthChoice > 0
    ? candidates[wavelengthChoice - 1]?.data ?? null
    : null;

  useEffect(() => {
    setSeries([]);
    setRoiRects([]);
    consumedPointToken.current = 0;
    consumedRoiToken.current = 0;
  }, [result?.view, setRoiRects]);

  const appendPoint = useCallback((sourceX: number, sourceY: number): void => {
    if (!result) return;
    const id = `P:${sourceX}:${sourceY}`;
    setSeries((current) => {
      if (current.some((item) => item.id === id)) {
        setError('该原始像素已在对比列表中。');
        return current;
      }
      if (current.length >= MAX_SERIES) {
        setError('光谱序列已达上限（12 条）。');
        return current;
      }
      const index = current.length + 1;
      setError(null);
      return [...current, {
        id,
        label: `P${index}(${sourceX},${sourceY})`,
        kind: 'point' as const,
        mean: Array.from({ length: result.view.channels }, (_, band) =>
          result.view.sample(sourceY, sourceX, band)),
        std: null,
        x: sourceX,
        y: sourceY,
        color: COLORS[(index - 1) % COLORS.length],
      }];
    });
  }, [result]);

  useEffect(() => {
    if (!spectrumRequest || spectrumRequest.token === consumedPointToken.current) return;
    consumedPointToken.current = spectrumRequest.token;
    appendPoint(spectrumRequest.x, spectrumRequest.y);
  }, [appendPoint, spectrumRequest]);

  useEffect(() => {
    if (!roiRequest || roiRequest.token === consumedRoiToken.current || !result) return;
    consumedRoiToken.current = roiRequest.token;
    const { x0, y0, x1, y1 } = roiRequest;
    const roi = extractRoiSpectrum(result.view, x0, y0, x1, y1);
    const left = Math.min(x0, x1);
    const top = Math.min(y0, y1);
    const right = Math.max(x0, x1);
    const bottom = Math.max(y0, y1);
    setSeries((current) => {
      if (current.length >= MAX_SERIES) {
        setError('光谱序列已达上限（12 条）。');
        return current;
      }
      const index = current.length + 1;
      setError(null);
      const rect: [number, number, number, number] = [left, top, right, bottom];
      setRoiRects([...useViewerStore.getState().roiRects, {
        id: `roi-${roiRequest.token}`,
        x0: left, y0: top, x1: right, y1: bottom,
        color: COLORS[(index - 1) % COLORS.length],
      }]);
      return [...current, {
        id: `ROI:${roiRequest.token}`,
        label: `ROI${index}(${roi.width}×${roi.height})`,
        kind: 'roi' as const,
        mean: Array.from(roi.mean),
        std: Array.from(roi.std),
        rect,
        color: COLORS[(index - 1) % COLORS.length],
      }];
    });
  }, [result, roiRequest, setRoiRects]);

  const remove = (id: string) => {
    setSeries((current) => {
      const next = current.filter((item) => item.id !== id);
      setRoiRects(useViewerStore.getState().roiRects.filter(
        (rect) => rect.id !== `roi-${id.replace('ROI:', '')}`,
      ));
      return next.map((item, index) => ({
        ...item,
        label: item.kind === 'roi'
          ? `ROI${index + 1}(${item.rect ? item.rect[2] - item.rect[0] + 1 : 0}×${item.rect ? item.rect[3] - item.rect[1] + 1 : 0})`
          : `P${index + 1}(${item.x},${item.y})`,
        color: COLORS[index % COLORS.length],
      }));
    });
  };

  const addPoint = () => {
    if (!pixel) return;
    appendPoint(pixel.x, pixel.y);
  };

  const coreSeries = series.map((item) => ({
    label: item.label,
    mean: item.mean,
    std: item.std,
  }));

  const exportCsv = () => {
    downloadText(formatSpectraCsv(coreSeries, wavelengths), 'spectrum.csv', 'text/csv;charset=utf-8');
  };
  const exportSvg = () => {
    downloadText(formatSpectraSvg(coreSeries, wavelengths), 'spectrum.svg', 'image/svg+xml;charset=utf-8');
  };
  const exportPng = async () => {
    try {
      const blob = await canvasToBlob(
        spectraChartToCanvas(series, wavelengths, 1200, 560, 2), 'png',
      );
      downloadBlob(blob, 'spectrum.png');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const width = 900;
  const height = 420;
  const plot = { left: 62, right: width - 24, top: 24, bottom: height - 52 };
  const allValues = series.flatMap((item) => [
    ...Array.from(item.mean),
    ...(item.std ? Array.from(item.std) : []),
  ]).filter(Number.isFinite);
  let yMin = allValues.length ? Math.min(...allValues) : 0;
  let yMax = allValues.length ? Math.max(...allValues) : 1;
  if (yMin === yMax) { yMin -= 1; yMax += 1; }
  const bandCount = Math.max(1, ...series.map((item) => item.mean.length));
  const axisValue = (index: number) => wavelengths && index < wavelengths.length
    ? Number(wavelengths[index]) : index;
  const axisMin = wavelengths && wavelengths.length ? Number(wavelengths[0]) : 0;
  const axisMax = wavelengths && wavelengths.length
    ? Number(wavelengths[wavelengths.length - 1]) : bandCount - 1;
  const xFor = (index: number) => plot.left
    + (axisMax === axisMin ? 0.5 : (axisValue(index) - axisMin) / (axisMax - axisMin))
      * (plot.right - plot.left);
  const yFor = (value: number) => plot.bottom
    - (value - yMin) / (yMax - yMin) * (plot.bottom - plot.top);
  const linePoints = (values: ArrayLike<number>) => Array.from(values, (value, index) => (
    Number.isFinite(value) ? `${xFor(index)},${yFor(Number(value))}` : ''
  )).filter(Boolean).join(' ');

  return (
    <section className="spectrum-panel" aria-labelledby="spectrum-title">
      <div className="spectrum-header">
        <div><h2 id="spectrum-title">多点光谱 / ROI 分析</h2><span>{variableName ?? '未选择变量'} · 原始像元全波段</span></div>
        <div className="toolbar-group">
          <button className="icon-button" disabled={!result || !pixel} onClick={addPoint} title="添加当前像素"><Plus size={14} /><span>加点</span></button>
          <button className="icon-button" disabled={series.length === 0} onClick={exportCsv} title="导出 CSV"><Download size={14} />CSV</button>
          <button className="icon-button" disabled={series.length === 0} onClick={exportSvg} title="导出 SVG"><Download size={14} />SVG</button>
          <button className="icon-button" disabled={series.length === 0} onClick={() => void exportPng()} title="导出 2x PNG"><Download size={14} />PNG</button>
          <button className="icon-button" disabled={series.length === 0} onClick={() => {
            setSeries([]);
            setRoiRects([]);
          }} title="清空采样点" aria-label="清空采样点"><Trash2 size={14} /></button>
          <button className="icon-button" onClick={onClose} aria-label="关闭光谱面板"><X size={14} /></button>
        </div>
      </div>
      {error && <div className="spectrum-error" role="alert">{error}<button onClick={() => setError(null)} aria-label="关闭光谱错误"><X size={12} /></button></div>}
      <div className="spectrum-content">
        <div className="spectrum-points">
          {candidates.length > 0 && (
            <label className="field">
              <span className="field-label">X 轴</span>
              <select
                className="select"
                value={wavelengthChoice}
                onChange={(event) => setWavelengthChoice(Number(event.target.value))}
              >
                <option value={0}>波段索引</option>
                {candidates.map((candidate, index) => (
                  <option value={index + 1} key={candidate.name}>{candidate.name}</option>
                ))}
              </select>
            </label>
          )}
          {series.length === 0
            ? <p className="muted">右键图像加点，或按住 Shift 拖拽框选 ROI。</p>
            : series.map((item) => (
              <div className="spectrum-point" key={item.id}>
                <span className="spectrum-swatch" style={{ background: item.color }} />
                <strong>{item.label}</strong>
                <small>{item.kind === 'roi' ? 'ROI ±1 std' : `${item.x},${item.y}`}</small>
                <button className="icon-button" onClick={() => remove(item.id)} aria-label={`删除 ${item.label}`}><Trash2 size={12} /></button>
              </div>
            ))}
          <button className="button button-secondary" disabled={!pixel} onClick={addPoint}><Plus size={13} />添加当前像素</button>
        </div>
        <div className="spectrum-chart-host">
          {series.length === 0 ? (
            <p className="muted">光谱图将在这里显示</p>
          ) : (
            <svg
              className="spectrum-svg"
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label="多点光谱与 ROI 均值阴影曲线"
            >
              <rect width={width} height={height} fill="#10151d" />
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => (
                <line
                  key={ratio}
                  x1={plot.left} y1={plot.bottom - ratio * (plot.bottom - plot.top)}
                  x2={plot.right} y2={plot.bottom - ratio * (plot.bottom - plot.top)}
                  stroke="#293340"
                />
              ))}
              {series.map((item) => {
                const upper = item.std
                  ? Array.from(item.mean, (value, index) => {
                    const deviation = Number(item.std![index]);
                    return Number.isFinite(value) && Number.isFinite(deviation)
                      ? `${xFor(index)},${yFor(Number(value) + deviation)}` : '';
                  }).filter(Boolean)
                  : [];
                const lower = item.std
                  ? Array.from(item.mean, (value, index) => {
                    const deviation = Number(item.std![index]);
                    return Number.isFinite(value) && Number.isFinite(deviation)
                      ? `${xFor(index)},${yFor(Number(value) - deviation)}` : '';
                  }).reverse().filter(Boolean)
                  : [];
                return (
                  <g key={item.id}>
                    {upper.length > 0 && (
                      <polygon points={`${upper.join(' ')} ${lower.join(' ')}`} fill={item.color} fillOpacity={0.2} />
                    )}
                    <polyline points={linePoints(item.mean)} fill="none" stroke={item.color} strokeWidth={2} />
                  </g>
                );
              })}
              <line x1={plot.left} y1={plot.top} x2={plot.left} y2={plot.bottom} stroke="#657486" />
              <line x1={plot.left} y1={plot.bottom} x2={plot.right} y2={plot.bottom} stroke="#657486" />
              <text x={(plot.left + plot.right) / 2} y={height - 14} fill="#aebdca" textAnchor="middle">
                {wavelengths ? 'Wavelength' : 'Band Index'}
              </text>
              {series.map((item, index) => (
                <text
                  key={item.id}
                  x={plot.right - 170}
                  y={plot.top + 16 + index * 18}
                  fill={item.color}
                  fontSize={12}
                >{item.label}</text>
              ))}
            </svg>
          )}
        </div>
      </div>
    </section>
  );
}
