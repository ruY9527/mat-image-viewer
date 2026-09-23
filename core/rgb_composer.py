"""RGB 波段合成"""

import numpy as np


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
