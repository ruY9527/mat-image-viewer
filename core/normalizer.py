"""图像归一化

支持:
    MIN_MAX     (X - min) / (max - min)
    PERCENTILE  2% ~ 98% 截断后归一化
    NONE        不归一化
"""

import numpy as np

import config


class Normalizer:
    MODE_MIN_MAX = "MIN_MAX"
    MODE_PERCENTILE = "PERCENTILE"
    MODE_NONE = "NONE"

    def normalize(
        self,
        image: np.ndarray,
        mode: str = "MIN_MAX",
        out_min: float = config.NORMALIZE_MIN,
        out_max: float = config.NORMALIZE_MAX,
    ) -> np.ndarray:
        if mode == self.MODE_NONE:
            return image
        if mode == self.MODE_PERCENTILE:
            return self.percentile_normalize(image, out_min, out_max)
        return self.min_max_normalize(image, out_min, out_max)

    @staticmethod
    def min_max_normalize(
        image: np.ndarray,
        out_min: float = 0.0,
        out_max: float = 1.0,
    ) -> np.ndarray:
        img = image.astype(np.float64)
        lo = float(np.min(img))
        hi = float(np.max(img))
        if hi - lo < 1e-12:
            return np.full(img.shape, out_min, dtype=np.float64)
        return (img - lo) / (hi - lo) * (out_max - out_min) + out_min

    @staticmethod
    def percentile_normalize(
        image: np.ndarray,
        out_min: float = 0.0,
        out_max: float = 1.0,
        low: float = config.PERCENTILE_LOW,
        high: float = config.PERCENTILE_HIGH,
    ) -> np.ndarray:
        img = image.astype(np.float64)
        lo = float(np.percentile(img, low))
        hi = float(np.percentile(img, high))
        if hi - lo < 1e-12:
            return np.full(img.shape, out_min, dtype=np.float64)
        clipped = np.clip(img, lo, hi)
        return (clipped - lo) / (hi - lo) * (out_max - out_min) + out_min
