import { Crosshair } from 'lucide-react';
import { useViewerStore } from '../store/viewerStore';

const CHANNEL_LABELS = ['R', 'G', 'B'] as const;

function formatValue(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (!Number.isFinite(value)) return value > 0 ? '+Inf' : '−Inf';
  return Math.abs(value) >= 10000 || (Math.abs(value) > 0 && Math.abs(value) < 0.001)
    ? value.toExponential(6)
    : value.toFixed(6);
}

/** 单波段显示 `Band N`，RGB 显示 `R[r]` / `G[g]` / `B[b]`（r/g/b 为真实波段索引）。 */
function channelLabel(index: number, count: number, band: number, bandsUsed: number[]): string {
  if (count === 1) return `Band ${band}`;
  const letter = CHANNEL_LABELS[index] ?? `C${index}`;
  const source = bandsUsed[index];
  return source === undefined ? letter : `${letter}[${source}]`;
}

export function PixelInspector() {
  const pixel = useViewerStore((state) => state.pixel);
  const result = useViewerStore((state) => state.result);
  return (
    <section className="panel-section pixel-inspector" aria-labelledby="pixel-title">
      <div className="panel-title"><span id="pixel-title"><Crosshair size={14} />Pixel Inspector</span>{pixel && <span className="tag">source</span>}</div>
      {!pixel || !result ? <p className="muted">点击图像查看原始像元；Resize 后自动反算坐标。</p> : <>
        <div className="pixel-coordinate"><strong>({pixel.x}, {pixel.y})</strong><span>原始 x, y</span></div>
        <div className="pixel-display-coordinate">渲染坐标 ({pixel.displayX}, {pixel.displayY})</div>
        <dl className="pixel-values">
          {pixel.values.map((value, index) => <div key={`${index}-${value}`}>
            <dt>{channelLabel(index, pixel.values.length, result.band, result.bandsUsed)}</dt>
            <dd title={String(value)}>{formatValue(value)}</dd>
          </div>)}
        </dl>
        {pixel.complexText && <div className="complex-value">复数：{pixel.complexText}</div>}
      </>}
    </section>
  );
}
