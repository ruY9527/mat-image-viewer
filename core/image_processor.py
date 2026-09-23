"""图像渲染核心流程

统一入口:
    result = ImageProcessor().render(data, settings)

内部流程:
    Squeeze → Dimension Detector → 统一 HWC
           → Single Band / RGB Composite
           → Normalization → Resize (可选) → 显示图像
"""

from dataclasses import dataclass

import cv2
import numpy as np

from core.dimension_detector import DimensionDetector
from core.normalizer import Normalizer
from core.rgb_composer import RGBComposer
from models.viewer_settings import ViewerSettings


@dataclass
class RenderResult:
    # 最终用于显示的浮点图像:
    #   单波段模式: (H, W)，已归一化到 [0,1]（若开启归一化）
    #   RGB 模式:   (H, W, 3)
    image: np.ndarray
    is_rgb: bool
    layout: str                 # 实际使用的维度布局 "2D" / "HWC" / "CHW"
    hwc: np.ndarray             # 统一后的 HWC 原始数据（供像素查询/光谱曲线）
    band: int                   # 当前单波段索引（RGB 模式为 -1）
    bands_used: tuple           # 实际使用的波段
    channels: int               # 总波段数
    stats: dict                 # 当前变量整体统计 min/max/mean/std


class ImageProcessor:
    """统一的图像处理入口"""

    def __init__(self):
        self._detector = DimensionDetector()
        self._normalizer = Normalizer()
        self._composer = RGBComposer()

    def render(self, data: np.ndarray, settings: ViewerSettings) -> RenderResult:
        hwc, layout = self._detector.to_hwc(np.squeeze(data), settings.dimension_mode)
        channels = hwc.shape[2]

        if settings.display_mode == "RGB" and channels >= 3:
            image, band, bands_used, is_rgb = self._render_rgb(hwc, settings)
        else:
            image, band, bands_used, is_rgb = self._render_single(hwc, settings)

        if settings.normalize and settings.normalize_mode != Normalizer.MODE_NONE:
            image = self._normalizer.normalize(image, settings.normalize_mode)

        if settings.auto_resize:
            image = self._resize(image, settings)

        return RenderResult(
            image=image,
            is_rgb=is_rgb,
            layout=layout,
            hwc=hwc,
            band=band,
            bands_used=bands_used,
            channels=channels,
            stats=self._statistics(hwc),
        )

    # ----------------------------------------------------------

    def _render_single(self, hwc: np.ndarray, settings: ViewerSettings):
        channels = hwc.shape[2]
        band = int(np.clip(settings.band_index, 0, channels - 1))
        return hwc[:, :, band].astype(np.float64), band, (band,), False

    def _render_rgb(self, hwc: np.ndarray, settings: ViewerSettings):
        channels = hwc.shape[2]
        r = int(np.clip(settings.red_band, 0, channels - 1))
        g = int(np.clip(settings.green_band, 0, channels - 1))
        b = int(np.clip(settings.blue_band, 0, channels - 1))
        rgb = self._composer.compose(hwc, r, g, b).astype(np.float64)
        # 对 RGB 三通道分别归一化，避免亮通道压制暗通道
        for c in range(3):
            channel = rgb[:, :, c]
            lo, hi = float(channel.min()), float(channel.max())
            if hi - lo > 1e-12:
                rgb[:, :, c] = (channel - lo) / (hi - lo)
            else:
                rgb[:, :, c] = 0.0
        return rgb, -1, (r, g, b), True

    @staticmethod
    def _resize(image: np.ndarray, settings: ViewerSettings) -> np.ndarray:
        interp_map = {
            "nearest": cv2.INTER_NEAREST,
            "bilinear": cv2.INTER_LINEAR,
            "bicubic": cv2.INTER_CUBIC,
        }
        interp = interp_map.get(settings.interpolation, cv2.INTER_LINEAR)
        return cv2.resize(
            image,
            (settings.output_width, settings.output_height),
            interpolation=interp,
        )

    @staticmethod
    def _statistics(data: np.ndarray) -> dict:
        arr = data.astype(np.float64)
        return {
            "min": float(arr.min()),
            "max": float(arr.max()),
            "mean": float(arr.mean()),
            "std": float(arr.std()),
        }

    def channel_count(self, data: np.ndarray, mode: str = "AUTO") -> int:
        return self._detector.channel_count(np.squeeze(data).shape, mode)
