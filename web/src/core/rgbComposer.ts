import type { HwcView } from './dimensionDetector';

export function composeRgb(view: HwcView, red: number, green: number, blue: number) {
  if (view.channels < 3) throw new RangeError('RGB 合成至少需要 3 个波段');
  const indices = [red, green, blue].map((value, index) => {
    const clamped = Math.max(0, Math.min(view.channels - 1, Math.trunc(value)));
    if (!Number.isFinite(clamped)) throw new RangeError(`${'RGB'[index]} 波段索引无效`);
    return clamped;
  }) as [number, number, number];
  return {
    channels: indices.map((band) => view.band(band)) as [Float64Array, Float64Array, Float64Array],
    bandsUsed: indices,
  };
}

/**
 * 与桌面版默认策略一致：3 通道直接用 0/1/2；
 * 多波段按 65% / 40% / 15% 位置估算，并保证三个波段互不相同。
 */
export function defaultRgbBands(channels: number): [number, number, number] {
  const last = Math.max(0, channels - 1);
  if (channels <= 3) {
    return [0, Math.min(1, last), Math.min(2, last)] as [number, number, number];
  }
  const bands = [0.65, 0.4, 0.15].map((ratio) => Math.min(last, Math.round(last * ratio))) as [
    number, number, number,
  ];
  // 极少数通道数下四舍五入会撞车，向相邻空闲波段挪一格保证互不相同。
  for (let index = 0; index < bands.length; index += 1) {
    while (bands.slice(0, index).includes(bands[index])) {
      bands[index] = bands[index] > 0 ? bands[index] - 1 : bands[index] + 1;
    }
  }
  return bands;
}
