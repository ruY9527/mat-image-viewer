import { useMemo } from 'react';
import { ArrowLeftRight, ClipboardCopy, Columns2, ScanLine, Sparkles } from 'lucide-react';
import { useViewerStore } from '../store/viewerStore';

const MODE_LABELS = {
  SIDE_BY_SIDE: '并排联动',
  SWIPE: '卷帘对比',
  DIFF: '残差热力',
} as const;

function formatMetric(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined) return 'N/A';
  if (Number.isNaN(value)) return 'N/A';
  if (!Number.isFinite(value)) return '∞';
  return value.toFixed(digits);
}

export function ComparePanel() {
  const compare = useViewerStore((state) => state.compare);
  const files = useViewerStore((state) => state.files);
  const currentFileId = useViewerStore((state) => state.currentFileId);
  const setCompareMode = useViewerStore((state) => state.setCompareMode);
  const selectSecondarySource = useViewerStore((state) => state.selectSecondarySource);
  const swapCompareSources = useViewerStore((state) => state.swapCompareSources);
  const updateCompareOptions = useViewerStore((state) => state.updateCompareOptions);
  const setNotice = (message: string) => useViewerStore.setState({ notice: message });

  const candidates = useMemo(
    () => files.flatMap((file) => file.variables
      .filter((variable) => variable.shape.length === 2 || variable.shape.length === 3)
      .map((variable) => ({ fileId: file.id, fileName: file.name, name: variable.name }))),
    [files],
  );

  const metricsText = useMemo(() => {
    const metrics = compare.metrics;
    if (!metrics) return '';
    return [
      `| 指标 | 数值 |`,
      `| --- | --- |`,
      `| RMSE | ${formatMetric(metrics.rmse, 6)} |`,
      `| MAE | ${formatMetric(metrics.mae, 6)} |`,
      `| PSNR (dB) | ${formatMetric(metrics.psnr, 4)} |`,
      `| SSIM | ${formatMetric(metrics.ssim, 6)} |`,
      `| SAM (°) | ${formatMetric(metrics.samDeg, 4)} |`,
      `| ERGAS | ${formatMetric(metrics.ergas, 4)} |`,
      `| Data Range | ${formatMetric(metrics.dataRange, 4)} |`,
      `| Valid Pixels | ${metrics.validPixels} / ${metrics.totalPixels} |`,
    ].join('\n');
  }, [compare.metrics]);

  if (!compare.enabled) return null;

  const metrics = compare.metrics;

  return (
    <section className="panel-section compare-panel" aria-label="双图对比控制">
      <div className="panel-title"><span><Columns2 size={14} />对比模式</span><span className="tag">P0</span></div>

      <div className="compare-modes">
        {(Object.keys(MODE_LABELS) as Array<keyof typeof MODE_LABELS>).map((mode) => (
          <button
            key={mode}
            className={`button ${compare.mode === mode ? 'button-primary' : 'button-secondary'}`}
            onClick={() => setCompareMode(mode)}
            aria-pressed={compare.mode === mode}
          >
            {mode === 'SIDE_BY_SIDE' ? <Columns2 size={14} /> : mode === 'SWIPE' ? <ScanLine size={14} /> : <Sparkles size={14} />}
            {MODE_LABELS[mode]}
          </button>
        ))}
      </div>

      <label className="field-label">A 图（当前）</label>
      <div className="muted">{currentFileId ?? '-'} / {useViewerStore.getState().currentVariableName ?? '-'}</div>

      <label className="field-label">B 图（对比源）</label>
      <select
        className="select-full"
        value={`${compare.secondaryFileId ?? ''}::${compare.secondaryVariableName ?? ''}`}
        onChange={(event) => {
          const [fileId, name] = event.target.value.split('::');
          if (fileId && name) void selectSecondarySource(fileId, name);
        }}
      >
        <option value="">请选择 B 图变量</option>
        {candidates.map((item) => (
          <option key={`${item.fileId}::${item.name}`} value={`${item.fileId}::${item.name}`}>
            {item.fileName} / {item.name}
          </option>
        ))}
      </select>

      <button className="button button-secondary compare-swap" onClick={() => void swapCompareSources()}>
        <ArrowLeftRight size={14} />交换 A/B
      </button>

      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={compare.sharedScale}
          onChange={(event) => updateCompareOptions({ sharedScale: event.target.checked })}
        />
        统一色阶（以 A 为基准）
      </label>

      <label className="field-label">Data Range</label>
      <input
        className="input-full"
        type="text"
        value={compare.dataRange === 'AUTO' ? 'AUTO' : String(compare.dataRange)}
        onChange={(event) => {
          const raw = event.target.value.trim();
          const parsed = Number(raw);
          updateCompareOptions({
            dataRange: raw.toUpperCase() === 'AUTO' || !Number.isFinite(parsed) ? 'AUTO' : parsed,
          });
        }}
      />

      <label className="field-label">ERGAS Ratio（默认 4）</label>
      <input
        className="input-full"
        type="number"
        min={0.1}
        step={0.5}
        value={compare.ergasRatio}
        onChange={(event) => {
          const value = Number(event.target.value);
          if (Number.isFinite(value) && value > 0) updateCompareOptions({ ergasRatio: value });
        }}
      />

      {compare.mode === 'SWIPE' && (
        <>
          <label className="field-label">卷帘位置 {Math.round(compare.splitRatio * 100)}%</label>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={compare.splitRatio}
            onChange={(event) => updateCompareOptions({ splitRatio: Number(event.target.value) })}
          />
        </>
      )}

      {compare.mode === 'DIFF' && (
        <>
          <label className="field-label">误差倍率 {compare.diffGain.toFixed(1)}x</label>
          <input
            type="range"
            min={1}
            max={20}
            step={0.5}
            value={compare.diffGain}
            onChange={(event) => updateCompareOptions({ diffGain: Number(event.target.value) })}
          />
        </>
      )}

      <div className="metrics-table" aria-label="科研指标">
        {!metrics && <p className="muted">选择 B 图后自动计算指标</p>}
        {metrics && (
          <>
            {!metrics.shapeMatch && <p className="muted">尺寸不一致，无法计算像素级指标</p>}
            <div><span>RMSE</span><strong>{formatMetric(metrics.rmse, 6)}</strong></div>
            <div><span>MAE</span><strong>{formatMetric(metrics.mae, 6)}</strong></div>
            <div><span>PSNR</span><strong>{formatMetric(metrics.psnr)} dB</strong></div>
            <div><span>SSIM</span><strong>{formatMetric(metrics.ssim, 6)}</strong></div>
            <div><span>SAM</span><strong>{formatMetric(metrics.samDeg)}°</strong></div>
            <div><span>ERGAS</span><strong>{formatMetric(metrics.ergas)}</strong></div>
            <div><span>有效像元</span><strong>{metrics.validPixels}/{metrics.totalPixels}</strong></div>
            <button
              className="button button-secondary compare-copy"
              disabled={!metricsText}
              onClick={() => { void navigator.clipboard?.writeText(metricsText).then(() => setNotice('指标已复制（Markdown）')); }}
            >
              <ClipboardCopy size={14} />复制指标
            </button>
          </>
        )}
      </div>
    </section>
  );
}
