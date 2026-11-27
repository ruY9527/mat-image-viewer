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
from core.mat_parser import MatParser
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
        self._data_ref: np.ndarray | None = None
        self._hwc_key: tuple[int, str] | None = None
        self._hwc_value: tuple[np.ndarray, str, dict] | None = None
        self._render_key: tuple | None = None
        self._render_result: RenderResult | None = None

    def render(self, data: np.ndarray, settings: ViewerSettings) -> RenderResult:
        data_key = (id(data), settings.dimension_mode)
        if data_key != self._hwc_key or self._data_ref is not data:
            hwc, layout = self._detector.to_hwc(
                np.squeeze(data), settings.dimension_mode
            )
            self._data_ref = data
            self._hwc_key = data_key
            self._hwc_value = (hwc, layout, self._statistics(hwc))
            self._render_key = None
            self._render_result = None
        hwc, layout, stats = self._hwc_value

        render_key = (
            data_key,
            settings.display_mode,
            settings.band_index,
            settings.red_band,
            settings.green_band,
            settings.blue_band,
            settings.normalize,
            settings.normalize_mode,
            settings.auto_resize,
            settings.output_width,
            settings.output_height,
            settings.interpolation,
        )
        if render_key == self._render_key and self._render_result is not None:
            return self._render_result

        channels = hwc.shape[2]
        if settings.display_mode == "RGB" and channels >= 3:
            image, band, bands_used, is_rgb = self._render_rgb(hwc, settings)
        else:
            image, band, bands_used, is_rgb = self._render_single(hwc, settings)

        if settings.normalize and settings.normalize_mode != Normalizer.MODE_NONE:
            image = self._normalizer.normalize(
                image, settings.normalize_mode, per_channel=is_rgb
            )

        if settings.auto_resize:
            image = self._resize(image, settings)

        self._render_result = RenderResult(
            image=image,
            is_rgb=is_rgb,
            layout=layout,
            hwc=hwc,
            band=band,
            bands_used=bands_used,
            channels=channels,
            stats=stats,
        )
        self._render_key = render_key
        return self._render_result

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
        # 仅组装原始浮点通道；归一化由 render() 按设置统一执行一次。
        rgb = self._composer.compose(hwc, r, g, b).astype(np.float64)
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
        return MatParser.statistics(data)

    def channel_count(self, data: np.ndarray, mode: str = "AUTO") -> int:
        return self._detector.channel_count(np.squeeze(data).shape, mode)
