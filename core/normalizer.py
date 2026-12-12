"""图像归一化与对比度增强

支持:
    MIN_MAX     (X - min) / (max - min)
    PERCENTILE  自定义百分位截断后归一化
    MANUAL      手动 [min, max] 截断线性拉伸
    NONE        不归一化
    apply_gamma 归一化后 [0,1] 区间幂律校正
    compute_histogram 256-bin 有限值直方图

所有函数对 NaN / ±Inf 免疫；常量图安全返回。
"""

import numpy as np

import config


class Normalizer:
    MODE_MIN_MAX = "MIN_MAX"
    MODE_PERCENTILE = "PERCENTILE"
    MODE_MANUAL = "MANUAL"
    MODE_NONE = "NONE"

    def normalize(
        self,
        image: np.ndarray,
        mode: str = "MIN_MAX",
        out_min: float = config.NORMALIZE_MIN,
        out_max: float = config.NORMALIZE_MAX,
        per_channel: bool = True,
        low: float = config.PERCENTILE_LOW,
        high: float = config.PERCENTILE_HIGH,
        manual_min: float | None = config.MANUAL_MIN,
        manual_max: float | None = config.MANUAL_MAX,
    ) -> np.ndarray:
        """归一化图像；三通道输入默认逐通道独立计算。

        非有限像元不参与统计，但会保留在结果中，由后续显示转换统一处理。
        """
        if mode == self.MODE_NONE:
            return image

        def apply(img: np.ndarray) -> np.ndarray:
            if mode == self.MODE_PERCENTILE:
                return self.percentile_normalize(
                    img, out_min, out_max, low=low, high=high
                )
            if mode == self.MODE_MANUAL:
                return self.manual_normalize(img, manual_min, manual_max, out_min, out_max)
            return self.min_max_normalize(img, out_min, out_max)

        if per_channel and image.ndim == 3 and image.shape[2] == 3:
            channels = [apply(image[:, :, index]) for index in range(3)]
            return np.stack(channels, axis=-1)
        return apply(image)

    @staticmethod
    def _finite_values(img: np.ndarray) -> np.ndarray:
        """返回有限值的一维视图/副本，避免 NaN/Inf 污染统计。"""
        return img[np.isfinite(img)]

    @classmethod
    def display_range(
        cls,
        image: np.ndarray,
        mode: str = "MIN_MAX",
        low: float = config.PERCENTILE_LOW,
        high: float = config.PERCENTILE_HIGH,
        manual_min: float | None = config.MANUAL_MIN,
        manual_max: float | None = config.MANUAL_MAX,
    ) -> tuple[float, float] | None:
        """返回归一化实际使用的物理区间 (lo, hi)。

        NONE / MANUAL 未配置 / 无有限像元时返回 None；NaN/Inf 不参与统计。
        """
        if mode == cls.MODE_NONE:
            return None
        if mode == cls.MODE_MANUAL:
            if (
                manual_min is None or manual_max is None
                or not np.isfinite(manual_min) or not np.isfinite(manual_max)
                or manual_max <= manual_min
            ):
                return None
            return float(manual_min), float(manual_max)
        img = np.asarray(image, dtype=np.float64)
        finite = cls._finite_values(img)
        if finite.size == 0:
            return None
        if mode == cls.MODE_PERCENTILE:
            return (
                float(np.percentile(finite, low)),
                float(np.percentile(finite, high)),
            )
        return float(np.min(finite)), float(np.max(finite))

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

    @staticmethod
    def manual_normalize(
        image: np.ndarray,
        lo: float | None,
        hi: float | None,
        out_min: float = 0.0,
        out_max: float = 1.0,
    ) -> np.ndarray:
        """按手动区间截断拉伸；区间非法时退化为常量图，不产生 NaN 扩散。"""
        img = image.astype(np.float64)
        if (
            lo is None or hi is None
            or not np.isfinite(lo) or not np.isfinite(hi)
            or hi <= lo
        ):
            result = np.full(img.shape, out_min, dtype=np.float64)
            result[~np.isfinite(img)] = img[~np.isfinite(img)]
            return result
        clipped = np.clip(img, float(lo), float(hi))
        with np.errstate(invalid="ignore"):
            return (clipped - lo) / (hi - lo) * (out_max - out_min) + out_min

    @staticmethod
    def apply_gamma(image: np.ndarray, gamma: float = 1.0) -> np.ndarray:
        """归一化后执行 y = clip(x,0,1)^gamma；gamma=1 零开销，NaN 保持 NaN。"""
        if gamma is None or not np.isfinite(gamma) or abs(float(gamma) - 1.0) < 1e-12:
            return image
        img = image.astype(np.float64, copy=False)
        result = np.clip(img, 0.0, 1.0) ** float(gamma)
        result[~np.isfinite(img)] = img[~np.isfinite(img)]
        return result

    @classmethod
    def compute_histogram(
        cls, image: np.ndarray, bins: int = 256
    ) -> dict:
        """有限值 256-bin 直方图；常量图与全无效图安全返回。"""
        img = np.asarray(image, dtype=np.float64)
        finite = cls._finite_values(img)
        count = max(2, int(bins))
        if finite.size == 0:
            lo, hi = 0.0, 1.0
            counts = np.zeros(count, dtype=np.int64)
        else:
            lo, hi = float(np.min(finite)), float(np.max(finite))
            if hi - lo < 1e-12:
                lo, hi = lo - 0.5, hi + 0.5
            counts, _ = np.histogram(finite, bins=count, range=(lo, hi))
        edges = np.linspace(lo, hi, count + 1)
        return {"counts": counts, "bin_edges": edges, "lo": lo, "hi": hi}


# 模块级别名，便于按规划文档中的函数签名直接导入
manual_normalize = Normalizer.manual_normalize
apply_gamma = Normalizer.apply_gamma
compute_histogram = Normalizer.compute_histogram
