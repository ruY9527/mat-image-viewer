import { useEffect, useState } from 'react';
import { Pause, Play, Repeat2 } from 'lucide-react';
import { useViewerStore } from '../store/viewerStore';

export type CineDimension = 'BAND' | 'FRAME';

/** 返回下一播放位置；非循环模式到达末尾时返回 null。 */
export function nextCineIndex(current: number, count: number, loop: boolean): number | null {
  if (current >= count - 1) return loop ? 0 : null;
  return current + 1;
}

export function CineMode() {
  const result = useViewerStore((state) => state.result);
  const settings = useViewerStore((state) => state.settings);
  const fileId = useViewerStore((state) => state.currentFileId);
  const variableName = useViewerStore((state) => state.currentVariableName);
  const updateSettings = useViewerStore((state) => state.updateSettings);
  const [playing, setPlaying] = useState(false);
  const [fps, setFps] = useState(8);
  const [loop, setLoop] = useState(true);
  const [dimension, setDimension] = useState<CineDimension>('BAND');
  const channels = result?.view.channels ?? 1;
  const frames = result?.view.frames ?? 1;
  const count = dimension === 'FRAME' ? frames : channels;
  const position = dimension === 'FRAME' ? settings.frame_index : settings.band_index;
  const dimensionLabel = dimension === 'FRAME' ? '帧' : '波段';

  useEffect(() => { setPlaying(false); }, [fileId, variableName, dimension]);
  useEffect(() => {
    if (frames <= 1) setDimension('BAND');
  }, [frames]);
  useEffect(() => {
    if (dimension === 'BAND' && settings.display_mode === 'RGB') setPlaying(false);
  }, [dimension, settings.display_mode]);
  useEffect(() => {
    const toggle = () => {
      const state = useViewerStore.getState();
      const available = dimension === 'FRAME'
        ? state.result?.view.frames ?? 1
        : state.result?.view.channels ?? 1;
      if (!state.result || available <= 1) return;
      if (dimension === 'BAND' && state.settings.display_mode === 'RGB') {
        state.updateSettings({ display_mode: 'SINGLE_BAND' });
      }
      setPlaying((value) => !value);
    };
    window.addEventListener('mat:cine-toggle', toggle);
    return () => window.removeEventListener('mat:cine-toggle', toggle);
  }, [dimension]);
  useEffect(() => {
    if (!playing || !result || count <= 1) return;
    const timer = window.setTimeout(() => {
      const currentSettings = useViewerStore.getState().settings;
      const current = dimension === 'FRAME'
        ? currentSettings.frame_index
        : currentSettings.band_index;
      const next = nextCineIndex(current, count, loop);
      if (next === null) {
        setPlaying(false);
        return;
      }
      updateSettings(dimension === 'FRAME' ? { frame_index: next } : { band_index: next });
    }, 1000 / fps);
    return () => window.clearTimeout(timer);
  }, [playing, fps, loop, count, dimension, result, settings.band_index, settings.frame_index, updateSettings]);

  return (
    <section className="panel-section cine-panel" aria-labelledby="cine-title">
      <div className="panel-title">
        <span id="cine-title">Cine Mode</span>
        <span className="tag">{count} {dimension === 'FRAME' ? 'frames' : 'bands'}</span>
      </div>
      {frames > 1 && (
        <div className="field">
          <label htmlFor="cine-dimension">播放维度</label>
          <select
            id="cine-dimension"
            className="select"
            value={dimension}
            onChange={(event) => setDimension(event.target.value as CineDimension)}
          >
            <option value="BAND">波段（Band）</option>
            <option value="FRAME">帧（Frame）</option>
          </select>
        </div>
      )}
      <div className="cine-controls">
        <button className="button button-secondary" disabled={!result || count <= 1}
          onClick={() => {
            if (!playing && dimension === 'BAND' && settings.display_mode === 'RGB') {
              updateSettings({ display_mode: 'SINGLE_BAND' });
            }
            setPlaying(!playing);
          }} aria-label={playing ? `暂停${dimensionLabel}播放` : `播放${dimensionLabel}`}>
          {playing ? <Pause size={14} /> : <Play size={14} />}{playing ? '暂停' : '播放'}
        </button>
        <button className={`icon-button ${loop ? 'is-active' : ''}`} onClick={() => setLoop(!loop)} aria-pressed={loop} title="循环播放" aria-label="循环播放"><Repeat2 size={15} /></button>
        <output className="cine-position">{Math.min(position + 1, count)} / {count}</output>
      </div>
      <div className="field">
        <div className="field-row"><label htmlFor="cine-fps">播放帧率</label><output htmlFor="cine-fps">{fps} fps</output></div>
        <input id="cine-fps" className="range" type="range" min={1} max={30} step={1} value={fps} onChange={(event) => setFps(Number(event.target.value))} />
      </div>
      <p className="help-text">
        空格播放 / 暂停，← / → 逐波段切换{frames > 1 ? '，Shift+← / → 逐帧切换。' : '。'}
      </p>
    </section>
  );
}
