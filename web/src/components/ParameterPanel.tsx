import { useEffect, useId, useState } from 'react';
import { COLORMAP_NAMES } from '../core/colormaps';
import { channelCount } from '../core/dimensionDetector';
import { defaultRgbBands, getRgbPresets } from '../core/rgbComposer';
import { HistogramPanel } from './HistogramPanel';
import { useViewerStore } from '../store/viewerStore';
import type {
  ComplexMode,
  DimensionMode,
  NormalizeMode,
} from '../types/settings';

const PERCENTILE_PRESETS: ReadonlyArray<readonly [number, number]> = [
  [1, 99], [2, 98], [0.5, 99.5],
];

interface NumberInputProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onValueChange: (value: number) => void;
}

function NumberInput({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  disabled = false,
  onValueChange,
}: NumberInputProps) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const update = (raw: string) => {
    setDraft(raw);
    if (raw.trim() === '') return;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const normalized = step === 1 ? Math.trunc(parsed) : parsed;
    const next = Math.max(min, Math.min(max, normalized));
    if (next !== value) onValueChange(next);
  };

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        className="input"
        id={id}
        type="number"
        value={draft}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onChange={(event) => update(event.target.value)}
        onBlur={() => setDraft(String(value))}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </div>
  );
}

interface RgbChannelFieldProps {
  id: string;
  label: string;
  value: number;
  channels: number;
  disabled: boolean;
  onValueChange: (value: number) => void;
}

function RgbChannelField({
  id,
  label,
  value,
  channels,
  disabled,
  onValueChange,
}: RgbChannelFieldProps) {
  return (
    <div className="field-row">
      <NumberInput
        id={`${id}-number`}
        label={`${label}通道编号`}
        value={value}
        min={0}
        max={Math.max(0, channels - 1)}
        disabled={disabled}
        onValueChange={onValueChange}
      />
      <div className="field">
        <label htmlFor={`${id}-select`}>{label}通道列表</label>
        <select
          className="select"
          id={`${id}-select`}
          value={value}
          disabled={disabled}
          onChange={(event) => onValueChange(Number(event.target.value))}
        >
          {Array.from({ length: channels }, (_, index) => (
            <option value={index} key={index}>波段 {index}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

export function ParameterPanel() {
  const id = useId();
  const currentFile = useViewerStore(
    (state) => state.files.find((file) => file.id === state.currentFileId) ?? null,
  );
  const currentVariableName = useViewerStore((state) => state.currentVariableName);
  const settings = useViewerStore((state) => state.settings);
  const result = useViewerStore((state) => state.result);
  const loading = useViewerStore((state) => state.loading);
  const updateSettings = useViewerStore((state) => state.updateSettings);

  const currentVariable = currentFile?.variables.find(
    (variable) => variable.name === currentVariableName,
  ) ?? null;

  let channels = result?.view.channels ?? 1;
  if (currentVariable) {
    try {
      channels = channelCount(currentVariable.shape, settings.dimension_mode);
    } catch {
      channels = 1;
    }
  }

  const rgbAvailable = channels >= 3;
  const frames = result?.view.frames ?? 1;
  const rgbActive = settings.display_mode === 'RGB';
  const bandDisabled = loading || !currentVariable || rgbActive;
  const rgbFieldDisabled = loading || !rgbActive || !rgbAvailable;
  const percentileDisabled = loading || settings.normalize_mode !== 'PERCENTILE';
  const manualDisabled = loading || settings.normalize_mode !== 'MANUAL';
  const lowMax = Math.max(0, Math.min(99.9, settings.percentileHigh - 0.1));
  const highMin = Math.min(100, Math.max(0.1, settings.percentileLow + 0.1));
  const rgbPresets = getRgbPresets(channels);
  const currentRgbPreset = Object.entries(rgbPresets).find(([, bands]) => (
    bands !== null && bands[0] === settings.red_band
    && bands[1] === settings.green_band && bands[2] === settings.blue_band
  ))?.[0] ?? 'AUTO';

  return (
    <section className="panel" aria-labelledby="parameter-panel-title" aria-busy={loading}>
      <div className="panel-section">
        <h2 className="panel-title" id="parameter-panel-title">显示参数</h2>
      </div>

      <HistogramPanel />

      <div className="panel-section">
        <div className="field">
          <span className="field-label">维度布局</span>
          <div className="segmented" role="group" aria-label="维度布局">
            {(['AUTO', 'HWC', 'CHW'] as DimensionMode[]).map((mode) => (
              <button
                type="button"
                className={settings.dimension_mode === mode ? 'button' : 'button button-secondary'}
                aria-pressed={settings.dimension_mode === mode}
                disabled={loading}
                key={mode}
                onClick={() => updateSettings({ dimension_mode: mode })}
              >
                {mode === 'AUTO' ? '自动' : mode}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <span className="field-label">显示模式</span>
          <div className="segmented" role="group" aria-label="显示模式">
            <button
              type="button"
              className={!rgbActive ? 'button' : 'button button-secondary'}
              aria-pressed={!rgbActive}
              disabled={loading}
              onClick={() => updateSettings({ display_mode: 'SINGLE_BAND' })}
            >
              单波段
            </button>
            <button
              type="button"
              className={rgbActive ? 'button' : 'button button-secondary'}
              aria-pressed={rgbActive}
              disabled={loading || !rgbAvailable}
              title={rgbAvailable ? '使用三个通道合成 RGB' : '当前布局少于三个通道'}
              onClick={() => updateSettings({ display_mode: 'RGB' })}
            >
              RGB
            </button>
          </div>
          {!rgbAvailable && <small>当前变量不足三通道，RGB 已禁用。</small>}
        </div>
      </div>

      {frames > 1 && (
        <div className="panel-section">
          <h3 className="panel-title">Frame / Batch</h3>
          <NumberInput
            id={`${id}-frame`}
            label="Frame / Batch 索引"
            value={settings.frame_index}
            min={0}
            max={Math.max(0, frames - 1)}
            disabled={loading || !currentVariable}
            onValueChange={(frame_index) => updateSettings({ frame_index })}
          />
          <div className="field">
            <div className="field-row">
              <label htmlFor={`${id}-frame-range`}>Frame / Batch 滑块</label>
              <output htmlFor={`${id}-frame-range`}>{settings.frame_index}</output>
            </div>
            <input
              className="range"
              id={`${id}-frame-range`}
              type="range"
              min={0}
              max={Math.max(0, frames - 1)}
              step={1}
              value={Math.max(0, Math.min(frames - 1, settings.frame_index))}
              disabled={loading || !currentVariable}
              onChange={(event) => updateSettings({ frame_index: Number(event.target.value) })}
            />
            <small>索引范围：0–{Math.max(0, frames - 1)}；Shift+← / → 逐帧切换</small>
          </div>
        </div>
      )}

      <div className="panel-section">
        <h3 className="panel-title">波段</h3>
        <NumberInput
          id={`${id}-band`}
          label="波段索引"
          value={settings.band_index}
          min={0}
          max={Math.max(0, channels - 1)}
          disabled={bandDisabled}
          onValueChange={(band_index) => updateSettings({ band_index })}
        />
        <div className="field">
          <div className="field-row">
            <label htmlFor={`${id}-band-range`}>波段滑块</label>
            <output htmlFor={`${id}-band-range`}>{settings.band_index}</output>
          </div>
          <input
            className="range"
            id={`${id}-band-range`}
            type="range"
            min={0}
            max={Math.max(0, channels - 1)}
            step={1}
            value={Math.max(0, Math.min(channels - 1, settings.band_index))}
            disabled={bandDisabled}
            onChange={(event) => updateSettings({ band_index: Number(event.target.value) })}
          />
          <small>索引范围：0–{Math.max(0, channels - 1)}{rgbActive ? '；RGB 模式下由分通道参数控制' : ''}</small>
        </div>

        <RgbChannelField
          id={`${id}-red`}
          label="红"
          value={settings.red_band}
          channels={channels}
          disabled={rgbFieldDisabled}
          onValueChange={(red_band) => updateSettings({ red_band })}
        />
        <RgbChannelField
          id={`${id}-green`}
          label="绿"
          value={settings.green_band}
          channels={channels}
          disabled={rgbFieldDisabled}
          onValueChange={(green_band) => updateSettings({ green_band })}
        />
        <RgbChannelField
          id={`${id}-blue`}
          label="蓝"
          value={settings.blue_band}
          channels={channels}
          disabled={rgbFieldDisabled}
          onValueChange={(blue_band) => updateSettings({ blue_band })}
        />
        <div className="field">
          <label htmlFor={`${id}-rgb-preset`}>RGB 预设</label>
          <select
            className="select"
            id={`${id}-rgb-preset`}
            value={currentRgbPreset}
            disabled={rgbFieldDisabled}
            onChange={(event) => {
              const bands = rgbPresets[event.target.value];
              const resolved = bands ?? defaultRgbBands(channels);
              updateSettings({
                red_band: resolved[0], green_band: resolved[1], blue_band: resolved[2],
              });
            }}
          >
            {Object.keys(rgbPresets).map((name) => (
              <option value={name} key={name}>{name}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="panel-section">
        <h3 className="panel-title">数值与颜色</h3>
        <div className="field">
          <label htmlFor={`${id}-normalize`}>归一化模式</label>
          <select
            className="select"
            id={`${id}-normalize`}
            value={settings.normalize_mode}
            disabled={loading}
            onChange={(event) => {
              const normalize_mode = event.target.value as NormalizeMode;
              updateSettings({ normalize_mode, normalize: normalize_mode !== 'NONE' });
            }}
          >
            <option value="MIN_MAX">最小值 / 最大值</option>
            <option value="PERCENTILE">百分位拉伸</option>
            <option value="MANUAL">手动 Min / Max</option>
            <option value="NONE">不归一化</option>
          </select>
        </div>
        <div className="field-row">
          <NumberInput
            id={`${id}-percentile-low`}
            label="百分位下限（%）"
            value={settings.percentileLow}
            min={0}
            max={lowMax}
            step={0.1}
            disabled={percentileDisabled}
            onValueChange={(percentileLow) => updateSettings({ percentileLow })}
          />
          <NumberInput
            id={`${id}-percentile-high`}
            label="百分位上限（%）"
            value={settings.percentileHigh}
            min={highMin}
            max={100}
            step={0.1}
            disabled={percentileDisabled}
            onValueChange={(percentileHigh) => updateSettings({ percentileHigh })}
          />
        </div>
        <div className="field">
          <span className="field-label">百分位快捷档</span>
          <div className="segmented" role="group" aria-label="百分位快捷档">
            {PERCENTILE_PRESETS.map(([low, high]) => (
              <button
                type="button"
                key={`${low}-${high}`}
                className="button button-secondary"
                disabled={percentileDisabled}
                onClick={() => updateSettings({ percentileLow: low, percentileHigh: high })}
              >
                {low}%–{high}%
              </button>
            ))}
          </div>
        </div>
        <div className="field-row">
          <NumberInput
            id={`${id}-manual-min`}
            label="手动 Min"
            value={settings.manualMin ?? 0}
            min={-1e12}
            max={1e12}
            step={0.1}
            disabled={manualDisabled}
            onValueChange={(manualMin) => updateSettings({ manualMin })}
          />
          <NumberInput
            id={`${id}-manual-max`}
            label="手动 Max"
            value={settings.manualMax ?? 1}
            min={-1e12}
            max={1e12}
            step={0.1}
            disabled={manualDisabled}
            onValueChange={(manualMax) => updateSettings({ manualMax })}
          />
        </div>
        <div className="field">
          <div className="field-row">
            <label htmlFor={`${id}-gamma`}>Gamma</label>
            <output htmlFor={`${id}-gamma`}>{settings.gamma.toFixed(2)}</output>
          </div>
          <input
            className="range"
            id={`${id}-gamma`}
            type="range"
            min={0.2}
            max={3}
            step={0.05}
            value={settings.gamma}
            onChange={(event) => updateSettings({ gamma: Number(event.target.value) })}
          />
          <button
            type="button"
            className="button button-secondary"
            onClick={() => updateSettings({ gamma: 1 })}
          >重置 Gamma</button>
        </div>

        <div className="field">
          <label htmlFor={`${id}-complex`}>复数显示</label>
          <select
            className="select"
            id={`${id}-complex`}
            value={settings.complex_mode}
            disabled={loading}
            onChange={(event) => updateSettings({ complex_mode: event.target.value as ComplexMode })}
          >
            <option value="MAGNITUDE">模值</option>
            <option value="PHASE">相位</option>
            <option value="REAL">实部</option>
            <option value="IMAG">虚部</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor={`${id}-colormap`}>Colormap</label>
          <select
            className="select"
            id={`${id}-colormap`}
            value={settings.colormap}
            disabled={loading}
            onChange={(event) => updateSettings({ colormap: event.target.value })}
          >
            {COLORMAP_NAMES.map((name) => <option value={name} key={name}>{name}</option>)}
          </select>
        </div>
      </div>

      <div className="panel-section">
        <h3 className="panel-title">输出</h3>
        <div className="field">
          <label className="field-row" htmlFor={`${id}-auto-resize`}>
            <input
              id={`${id}-auto-resize`}
              type="checkbox"
              checked={settings.auto_resize}
              disabled={loading}
              onChange={(event) => updateSettings({ auto_resize: event.target.checked })}
            />
            自动调整输出尺寸
          </label>
        </div>
        <div className="field-row">
          <NumberInput
            id={`${id}-output-width`}
            label="输出宽度"
            value={settings.output_width}
            min={1}
            max={16384}
            disabled={loading || !settings.auto_resize}
            onValueChange={(output_width) => updateSettings({ output_width })}
          />
          <NumberInput
            id={`${id}-output-height`}
            label="输出高度"
            value={settings.output_height}
            min={1}
            max={16384}
            disabled={loading || !settings.auto_resize}
            onValueChange={(output_height) => updateSettings({ output_height })}
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-interpolation`}>插值方式</label>
          <select
            className="select"
            id={`${id}-interpolation`}
            value={settings.interpolation}
            disabled={loading || !settings.auto_resize}
            onChange={(event) => updateSettings({
              interpolation: event.target.value as 'nearest' | 'bilinear' | 'bicubic',
            })}
          >
            <option value="nearest">最近邻</option>
            <option value="bilinear">双线性</option>
            <option value="bicubic">双三次</option>
          </select>
        </div>
        <div className="field">
          <label className="field-row" htmlFor={`${id}-show-colorbar`}>
            <input
              id={`${id}-show-colorbar`}
              type="checkbox"
              checked={settings.show_colorbar}
              disabled={loading}
              onChange={(event) => updateSettings({ show_colorbar: event.target.checked })}
            />
            显示色条
          </label>
        </div>
      </div>
    </section>
  );
}
