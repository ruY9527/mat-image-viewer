export type DimensionMode = 'AUTO' | 'HWC' | 'CHW';
export type DisplayMode = 'SINGLE_BAND' | 'RGB';
export type NormalizeMode = 'MIN_MAX' | 'PERCENTILE' | 'MANUAL' | 'NONE';
export type Interpolation = 'nearest' | 'bilinear' | 'bicubic';
export type ComplexMode = 'MAGNITUDE' | 'LOG_MAGNITUDE' | 'PHASE' | 'REAL' | 'IMAG';

/** 与桌面版 ViewerSettings 对齐，并增加网页版百分位和复数显示参数。 */
export interface ViewerSettings {
  dimension_mode: DimensionMode;
  band_index: number;
  frame_index: number;
  display_mode: DisplayMode;
  red_band: number;
  green_band: number;
  blue_band: number;
  normalize: boolean;
  normalize_mode: NormalizeMode;
  percentileLow: number;
  percentileHigh: number;
  manualMin: number | null;
  manualMax: number | null;
  gamma: number;
  colormap: string;
  auto_resize: boolean;
  output_width: number;
  output_height: number;
  interpolation: Interpolation;
  show_colorbar: boolean;
  complex_mode: ComplexMode;
}

export const DEFAULT_SETTINGS: ViewerSettings = {
  dimension_mode: 'AUTO',
  band_index: 15,
  frame_index: 0,
  display_mode: 'SINGLE_BAND',
  red_band: 20,
  green_band: 10,
  blue_band: 5,
  normalize: true,
  normalize_mode: 'MIN_MAX',
  percentileLow: 2,
  percentileHigh: 98,
  manualMin: null,
  manualMax: null,
  gamma: 1,
  colormap: 'gray',
  auto_resize: false,
  output_width: 512,
  output_height: 512,
  interpolation: 'bilinear',
  show_colorbar: false,
  complex_mode: 'MAGNITUDE',
};
