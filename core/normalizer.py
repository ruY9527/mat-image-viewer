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
        per_channel: bool = True,
    ) -> np.ndarray:
        """归一化图像；三通道输入默认逐通道独立计算。

        非有限像元不参与统计，但会保留在结果中，由后续显示转换统一处理。
        """
        if mode == self.MODE_NONE:
            return image
        normalizer = (
            self.percentile_normalize
            if mode == self.MODE_PERCENTILE
            else self.min_max_normalize
        )
        if per_channel and image.ndim == 3 and image.shape[2] == 3:
            channels = [
                normalizer(image[:, :, index], out_min, out_max)
                for index in range(3)
            ]
            return np.stack(channels, axis=-1)
        return normalizer(image, out_min, out_max)

    @staticmethod
    def _finite_values(img: np.ndarray) -> np.ndarray:
        """返回有限值的一维视图/副本，避免 NaN/Inf 污染统计。"""
        return img[np.isfinite(img)]

    @classmethod
    def min_max_normalize(
        cls,
        image: np.ndarray,
        out_min: float = 0.0,
        out_max: float = 1.0,
    ) -> np.ndarray:
        img = image.astype(np.float64)
        finite = cls._finite_values(img)
        if finite.size == 0:
            return np.zeros(img.shape, dtype=np.float64)
        lo = float(np.min(finite))
        hi = float(np.max(finite))
        if hi - lo < 1e-12:
            result = np.full(img.shape, out_min, dtype=np.float64)
            result[~np.isfinite(img)] = img[~np.isfinite(img)]
            return result
        with np.errstate(invalid="ignore"):
            return (img - lo) / (hi - lo) * (out_max - out_min) + out_min

    @classmethod
    def percentile_normalize(
        cls,
        image: np.ndarray,
        out_min: float = 0.0,
        out_max: float = 1.0,
        low: float = config.PERCENTILE_LOW,
        high: float = config.PERCENTILE_HIGH,
    ) -> np.ndarray:
        img = image.astype(np.float64)
        finite = cls._finite_values(img)
        if finite.size == 0:
            return np.zeros(img.shape, dtype=np.float64)
        lo = float(np.percentile(finite, low))
        hi = float(np.percentile(finite, high))
        if hi - lo < 1e-12:
            result = np.full(img.shape, out_min, dtype=np.float64)
            result[~np.isfinite(img)] = img[~np.isfinite(img)]
            return result
        clipped = np.clip(img, lo, hi)
        with np.errstate(invalid="ignore"):
            return (clipped - lo) / (hi - lo) * (out_max - out_min) + out_min
