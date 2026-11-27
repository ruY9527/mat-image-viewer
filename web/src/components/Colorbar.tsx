import { colormapCss } from '../core/colormaps';
import { useViewerStore } from '../store/viewerStore';

function formatStatistic(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (Object.is(value, -0)) return '0';
  const magnitude = Math.abs(value);
  if (magnitude !== 0 && (magnitude >= 10000 || magnitude < 0.001)) {
    return value.toExponential(3);
  }
  return Number(value.toPrecision(6)).toString();
}

export function Colorbar() {
  const settings = useViewerStore((state) => state.settings);
  const result = useViewerStore((state) => state.result);

  if (!result) {
    return (
      <section className="panel colorbar" aria-label="色条">
        <p className="status-message">完成图像渲染后显示色条。</p>
      </section>
    );
  }

  if (settings.display_mode === 'RGB' || result.raster.channels === 3) {
    return (
      <section className="panel colorbar" aria-label="色条">
        <p className="status-message">RGB 模式按红、绿、蓝通道独立着色，单通道色条已隐藏。</p>
      </section>
    );
  }

  const { min, max } = result.bandStats;
  const finiteRange = Number.isFinite(min) && Number.isFinite(max);
  const normalized = settings.normalize && settings.normalize_mode !== 'NONE';
  const minimum = formatStatistic(min);
  const maximum = formatStatistic(max);

  return (
    <section className="panel colorbar" aria-labelledby="colorbar-title">
      <div className="panel-section">
        <h2 className="panel-title" id="colorbar-title">色条 · {settings.colormap}</h2>
        <small>波段 {result.bandsUsed[0] ?? result.band}</small>
      </div>

      {finiteRange ? (
        <>
          <div
            className="colorbar-gradient"
            role="img"
            aria-label={`${settings.colormap} 色条，统计范围从 ${minimum} 到 ${maximum}`}
            style={{ background: colormapCss(settings.colormap) }}
          />
          <div className="field-row" aria-label="色条端点">
            <span>{minimum}</span>
            <span>{maximum}</span>
          </div>
          <small>
            {normalized
              ? `原始统计范围；显示映射为 0–1${settings.normalize_mode === 'PERCENTILE' ? `（百分位 ${settings.percentileLow}%–${settings.percentileHigh}%）` : ''}。`
              : '未归一化；端点为原始 / 转换前统计范围，渲染时按 uint8 规则转换。'}
          </small>
        </>
      ) : (
        <p className="status-message">当前波段没有有限数值，色条范围待补充。</p>
      )}
    </section>
  );
}
