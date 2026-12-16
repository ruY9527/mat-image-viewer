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
    display_range: tuple[float, float] | None = None  # 单波段归一化物理区间
    raw_hwc: np.ndarray | None = None   # 复数投影前的原始 HWC（供像素面板）
    complex_mode: str | None = None     # 实际使用的复数投影模式
    frame: int = 0                      # 实际渲染帧（越界请求已钳位）
    frames: int = 1                     # squeeze 后张量的总帧数


class ImageProcessor:
    """统一的图像处理入口"""

    def __init__(self):
        self._detector = DimensionDetector()
        self._normalizer = Normalizer()
        self._composer = RGBComposer()
        self._data_ref: np.ndarray | None = None
        self._hwc_key: tuple | None = None
        # (当前帧 HWC, layout, 全局 stats, 当前帧原始复数 HWC, frame, frames)
        self._hwc_value: tuple | None = None
        self._stats_key: tuple | None = None
        self._stats_value: dict | None = None
        self._render_key: tuple | None = None
        self._render_result: RenderResult | None = None

    def render(self, data: np.ndarray, settings: ViewerSettings) -> RenderResult:
        data = np.asarray(data)
        squeezed = np.squeeze(data)
        is_complex = np.iscomplexobj(data)
        complex_mode = settings.complex_mode if is_complex else None
        frames = self._detector.frame_count(squeezed.shape)
        frame = max(0, min(frames - 1, int(settings.frame_index)))
        data_key = (id(data), settings.dimension_mode, complex_mode, frame)
        stats_key = (id(data), settings.dimension_mode, complex_mode)
        if data_key != self._hwc_key or self._data_ref is not data:
            hwc, layout = self._detector.to_hwc(
                squeezed, settings.dimension_mode, frame_index=frame
            )
            raw_hwc = hwc if is_complex else None
            if is_complex:
                hwc = self._project_complex(hwc, settings.complex_mode)
            if stats_key != self._stats_key or self._data_ref is not data:
                # 统计始终覆盖整个张量；布局置换不改变统计值，4D 无需复制成 HWC。
                stats_source = (
                    self._project_complex(squeezed, settings.complex_mode)
                    if is_complex else squeezed
                )
                self._stats_key = stats_key
                self._stats_value = self._statistics(stats_source)
            self._data_ref = data
            self._hwc_key = data_key
            self._hwc_value = (
                hwc, layout, self._stats_value, raw_hwc, frame, frames
            )
            self._render_key = None
            self._render_result = None
        hwc, layout, stats, raw_hwc, frame, frames = self._hwc_value

        render_key = (
            data_key,
            complex_mode,
            settings.display_mode,
            settings.band_index,
            settings.red_band,
            settings.green_band,
            settings.blue_band,
            settings.normalize,
            settings.normalize_mode,
            settings.percentile_low,
            settings.percentile_high,
            settings.manual_min,
            settings.manual_max,
            settings.gamma,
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

        normalizing = (
            settings.normalize and settings.normalize_mode != Normalizer.MODE_NONE
        )
        display_range = None
        if normalizing and not is_rgb:
            display_range = self._normalizer.display_range(
                image,
                settings.normalize_mode,
                settings.percentile_low,
                settings.percentile_high,
                settings.manual_min,
                settings.manual_max,
            )
        if normalizing:
            image = self._normalizer.normalize(
                image,
                settings.normalize_mode,
                per_channel=is_rgb,
                low=settings.percentile_low,
                high=settings.percentile_high,
                manual_min=settings.manual_min,
                manual_max=settings.manual_max,
            )

        # Gamma 在归一化之后、Resize/Colormap 之前执行。
        image = self._normalizer.apply_gamma(image, settings.gamma)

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
            display_range=display_range,
            raw_hwc=raw_hwc,
            complex_mode=complex_mode,
            frame=frame,
            frames=frames,
        )
        self._render_key = render_key
        return self._render_result

    # ----------------------------------------------------------

    @staticmethod
    def _project_complex(hwc: np.ndarray, mode: str) -> np.ndarray:
        """将复数 HWC 投影为实数浮点数组；NaN/Inf 按逐元素语义保留。"""
        with np.errstate(invalid="ignore", over="ignore"):
            if mode == "LOG_MAGNITUDE":
                return np.log1p(np.abs(hwc))
            if mode == "PHASE":
                return np.angle(hwc)
            if mode == "REAL":
                return np.asarray(hwc.real, dtype=np.float64)
            if mode == "IMAG":
                return np.asarray(hwc.imag, dtype=np.float64)
            return np.abs(hwc)  # MAGNITUDE（含未知模式的安全回退）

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

    def frame_count(self, data: np.ndarray) -> int:
        return self._detector.frame_count(np.squeeze(data).shape)
