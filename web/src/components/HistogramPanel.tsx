import { useMemo, useState } from 'react';
import { computeHistogram, percentile, type HistogramData } from '../core/normalizer';
import { useViewerStore } from '../store/viewerStore';

const WIDTH = 260;
const HEIGHT = 104;
const COLORS = ['#55c2b1', '#ff9e64', '#78a9ff'];

interface HistogramSeries {
  band: number;
  data: HistogramData;
  range: [number, number] | null;
}

function stretchRange(
  data: Float64Array,
  histogram: HistogramData,
  mode: string,
  low: number,
  high: number,
  manualMin: number | null,
  manualMax: number | null,
): [number, number] | null {
  if (mode === 'NONE') return null;
  if (mode === 'MANUAL') return [manualMin ?? histogram.lo, manualMax ?? histogram.hi];
  if (mode === 'PERCENTILE') {
    const finite = Array.from(data).filter(Number.isFinite).sort((a, b) => a - b);
    if (finite.length === 0) return null;
    return [percentile(finite, low), percentile(finite, high)];
  }
  return [histogram.lo, histogram.hi];
}

/** 右侧参数面板中的实时 256-bin 直方图；RGB 模式叠加三条半透明曲线。 */
export function HistogramPanel() {
  const result = useViewerStore((state) => state.result);
  const settings = useViewerStore((state) => state.settings);
  const [logY, setLogY] = useState(false);

  const series = useMemo<HistogramSeries[]>(() => {
    if (!result) return [];
    const bands = settings.display_mode === 'RGB'
      ? result.bandsUsed.slice(0, 3)
      : [result.bandsUsed[0]];
    return bands.map((band) => {
      const data = result.view.band(band);
      const histogram = computeHistogram(data, 256);
      return {
        band,
        data: histogram,
        range: stretchRange(
          data, histogram, settings.normalize_mode,
          settings.percentileLow, settings.percentileHigh,
          settings.manualMin, settings.manualMax,
        ),
      };
    });
  }, [result, settings.display_mode, settings.normalize_mode, settings.percentileLow,
    settings.percentileHigh, settings.manualMin, settings.manualMax]);

  const peak = Math.max(1, ...series.map((item) => {
    const counts = item.data.counts;
    let max = 0;
    for (let index = 0; index < counts.length; index += 1) {
      const value = logY ? Math.log1p(counts[index]) : counts[index];
      if (value > max) max = value;
    }
    return max;
  }));
  const xFor = (value: number, histogram: HistogramData) => (
    (value - histogram.lo) / (histogram.hi - histogram.lo || 1) * WIDTH
  );

  return (
    <details className="panel-section histogram-panel" open>
      <summary className="panel-title">直方图与增强</summary>
      {series.length === 0 ? (
        <p className="muted">加载图像后显示当前波段直方图</p>
      ) : (
        <>
          <svg
            className="histogram-svg"
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            role="img"
            aria-label="当前波段有限值直方图与拉伸区间"
          >
            <rect width={WIDTH} height={HEIGHT} fill="#101820" />
            <line x1={0} y1={HEIGHT - 1} x2={WIDTH} y2={HEIGHT - 1} stroke="#8fb8b1" />
            {series.map((item, seriesIndex) => (
              <g key={item.band} opacity={series.length > 1 ? 0.55 : 1}>
                {Array.from(item.data.counts, (count, index) => {
                  const value = logY ? Math.log1p(count) : count;
                  const barHeight = value / peak * (HEIGHT - 6);
                  return (
                    <rect
                      key={index}
                      x={index / item.data.counts.length * WIDTH}
                      y={HEIGHT - 1 - barHeight}
                      width={WIDTH / item.data.counts.length + 0.5}
                      height={barHeight}
                      fill={COLORS[seriesIndex % COLORS.length]}
                    />
                  );
                })}
                {item.range?.map((value, markerIndex) => (
                  <line
                    key={markerIndex}
                    x1={xFor(value, item.data)}
                    y1={0}
                    x2={xFor(value, item.data)}
                    y2={HEIGHT - 1}
                    stroke="#f43f5e"
                    strokeWidth={1}
                  />
                ))}
              </g>
            ))}
          </svg>
          <div className="histogram-legend">
            {series.map((item, index) => (
              <span key={item.band}>
                <i style={{ background: COLORS[index % COLORS.length] }} />
                B{item.band}
                {item.range ? ` [${item.range[0].toPrecision(4)}, ${item.range[1].toPrecision(4)}]` : ''}
              </span>
            ))}
          </div>
        </>
      )}
      <label className="field-row histogram-log">
        <input type="checkbox" checked={logY} onChange={(event) => setLogY(event.target.checked)} />
        Log Y（长尾分布更易读）
      </label>
    </details>
  );
}
