"""RGB 波段合成与智能预设"""

import numpy as np

import config


class RGBComposer:
    """从 HWC 数组中选取 R / G / B 三个波段合成彩色图像"""

    @staticmethod
    def compose(data_hwc: np.ndarray, red: int, green: int, blue: int) -> np.ndarray:
        channels = data_hwc.shape[2]
        for name, idx in (("R", red), ("G", green), ("B", blue)):
            if not 0 <= idx < channels:
                raise IndexError(f"{name} 波段索引 {idx} 超出范围 [0, {channels - 1}]")

        r = data_hwc[:, :, red]
        g = data_hwc[:, :, green]
        b = data_hwc[:, :, blue]
        return np.stack([r, g, b], axis=-1)

    @staticmethod
    def auto_bands(channels: int) -> tuple[int, int, int]:
        """C==3 → [0,1,2]；C>3 → 65%/40%/15% 分位波段。"""
        if channels == 3:
            return (0, 1, 2)
        if channels < 3:
            return (0, 0, 0)
        return (
            max(0, min(channels - 1, int(0.65 * (channels - 1) + 0.5))),
            max(0, min(channels - 1, int(0.40 * (channels - 1) + 0.5))),
            max(0, min(channels - 1, int(0.15 * (channels - 1) + 0.5))),
        )

    @classmethod
    def rgb_presets(cls, channels: int) -> dict[str, tuple[int, int, int] | None]:
        """按通道数过滤可用预设；None 表示 Auto（需运行时计算）。"""
        if channels < 3:
            return {"AUTO": None}
        presets: dict[str, tuple[int, int, int] | None] = {"AUTO": None}
        named = (
            ("NATURAL_012", config.RGB_PRESETS["NATURAL_012"]),
            ("BGR_210", config.RGB_PRESETS["BGR_210"]),
            ("NIR_FALSE_COLOR_321", config.RGB_PRESETS["NIR_FALSE_COLOR_321"]),
            ("HSI_31_TRUE", config.RGB_PRESETS["HSI_31_TRUE"]),
            ("AVIRIS_TRUE", config.RGB_PRESETS["AVIRIS_TRUE"]),
            ("AVIRIS_FALSE", config.RGB_PRESETS["AVIRIS_FALSE"]),
        )
        for name, bands in named:
            if all(0 <= band < channels for band in bands):
                presets[name] = tuple(bands)
        return presets
