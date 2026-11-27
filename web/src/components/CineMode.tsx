import { useEffect, useState } from 'react';
import { Pause, Play, Repeat2 } from 'lucide-react';
import { useViewerStore } from '../store/viewerStore';

export function CineMode() {
  const result = useViewerStore((state) => state.result);
  const settings = useViewerStore((state) => state.settings);
  const fileId = useViewerStore((state) => state.currentFileId);
  const variableName = useViewerStore((state) => state.currentVariableName);
  const updateSettings = useViewerStore((state) => state.updateSettings);
  const [playing, setPlaying] = useState(false);
  const [fps, setFps] = useState(8);
  const [loop, setLoop] = useState(true);
  const channels = result?.view.channels ?? 1;

  useEffect(() => { setPlaying(false); }, [fileId, variableName]);
  useEffect(() => { if (settings.display_mode === 'RGB') setPlaying(false); }, [settings.display_mode]);
  useEffect(() => {
    const toggle = () => {
      const state = useViewerStore.getState();
      if (!state.result || state.result.view.channels <= 1) return;
      if (state.settings.display_mode === 'RGB') state.updateSettings({ display_mode: 'SINGLE_BAND' });
      setPlaying((value) => !value);
    };
    window.addEventListener('mat:cine-toggle', toggle);
    return () => window.removeEventListener('mat:cine-toggle', toggle);
  }, []);
  useEffect(() => {
    if (!playing || !result || channels <= 1) return;
    const timer = window.setTimeout(() => {
      const current = useViewerStore.getState().settings.band_index;
      if (current >= channels - 1 && !loop) {
        setPlaying(false);
        return;
      }
      updateSettings({ band_index: current >= channels - 1 ? 0 : current + 1 });
    }, 1000 / fps);
    return () => window.clearTimeout(timer);
  }, [playing, fps, loop, channels, result, settings.band_index, updateSettings]);

  return (
    <section className="panel-section cine-panel" aria-labelledby="cine-title">
      <div className="panel-title"><span id="cine-title">Cine Mode</span><span className="tag">{channels} bands</span></div>
      <div className="cine-controls">
        <button className="button button-secondary" disabled={!result || channels <= 1}
          onClick={() => {
            if (!playing && settings.display_mode === 'RGB') updateSettings({ display_mode: 'SINGLE_BAND' });
            setPlaying(!playing);
          }} aria-label={playing ? '暂停波段播放' : '播放波段'}>
          {playing ? <Pause size={14} /> : <Play size={14} />}{playing ? '暂停' : '播放'}
        </button>
        <button className={`icon-button ${loop ? 'is-active' : ''}`} onClick={() => setLoop(!loop)} aria-pressed={loop} title="循环播放" aria-label="循环播放"><Repeat2 size={15} /></button>
        <output className="cine-position">{Math.min(settings.band_index + 1, channels)} / {channels}</output>
      </div>
      <div className="field">
        <div className="field-row"><label htmlFor="cine-fps">播放帧率</label><output htmlFor="cine-fps">{fps} fps</output></div>
        <input id="cine-fps" className="range" type="range" min={1} max={30} step={1} value={fps} onChange={(event) => setFps(Number(event.target.value))} />
      </div>
      <p className="help-text">空格播放 / 暂停，← / → 逐波段切换。</p>
    </section>
  );
}
