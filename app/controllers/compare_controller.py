"""双图对比控制器：管理 B 图数据源、共享色阶、指标缓存。

遵循 GUI → Controller → Core 分层，本模块不导入 PySide6。
"""

from collections.abc import Callable
from pathlib import Path

import numpy as np

import config
from core.compare_metrics import (
    CompareMetrics,
    compute_cube_metrics,
    compute_diff_map,
)
from core.image_processor import ImageProcessor, RenderResult
from models.mat_file import MatFile
from models.viewer_settings import ViewerSettings


class CompareController:
    def __init__(
        self,
        settings: ViewerSettings,
        loader: Callable[[str | Path], MatFile],
        primary_render: Callable[[], RenderResult | None],
    ):
        self.settings = settings
        self._loader = loader
        self._primary_render = primary_render
        self._processor = ImageProcessor()
        self._secondary_file: MatFile | None = None
        self._secondary_variable = None
        self._secondary_result: RenderResult | None = None
        self._secondary_key: tuple | None = None
        self._metrics: CompareMetrics | None = None
        self._metrics_key: tuple | None = None

    # ----------------------------------------------------------
    # 数据源
    # ----------------------------------------------------------

    @property
    def secondary_result(self) -> RenderResult | None:
        return self._secondary_result

    @property
    def secondary_variable_name(self) -> str | None:
        return self._secondary_variable.name if self._secondary_variable else None

    @property
    def secondary_file_name(self) -> str | None:
        return self._secondary_file.name if self._secondary_file else None

    @property
    def secondary_path(self) -> Path | None:
        return self._secondary_file.path if self._secondary_file else None

    def select_secondary(self, path: str | Path, variable_name: str) -> RenderResult:
        mat_file = self._loader(path)
        variable = mat_file.get_variable(variable_name)
        self._secondary_file = mat_file
        self._secondary_variable = variable
        self._secondary_key = None
        return self._ensure_secondary_result()

    def clear_secondary(self):
        self._secondary_file = None
        self._secondary_variable = None
        self._secondary_result = None
        self._secondary_key = None
        self._metrics = None
        self._metrics_key = None

    def swap(self) -> RenderResult | None:
        """交换 A/B；A 由外部 ImageController 负责切换。"""
        return self._secondary_result

    # ----------------------------------------------------------
    # 渲染与指标
    # ----------------------------------------------------------

    def _ensure_secondary_result(self) -> RenderResult:
        if self._secondary_variable is None:
            raise RuntimeError("尚未选择对比变量")
        key = (
            id(self._secondary_variable.data),
            self.settings.dimension_mode,
            self.settings.complex_mode,
            self.settings.frame_index,
            self.settings.display_mode,
            self.settings.band_index,
            self.settings.red_band,
            self.settings.green_band,
            self.settings.blue_band,
            self.settings.normalize,
            self.settings.normalize_mode,
            self.settings.percentile_low,
            self.settings.percentile_high,
        )
        if self._secondary_key != key or self._secondary_result is None:
            self._secondary_result = self._processor.render(
                self._secondary_variable.data, self.settings
            )
            self._secondary_key = key
            self._metrics_key = None
        return self._secondary_result

    def metrics(self) -> CompareMetrics | None:
        """仅在数据源、维度布局、Data Range、ERGAS Ratio 变化时重算。"""
        primary = self._primary_render()
        if primary is None or self._secondary_variable is None:
            return None
        secondary = self._ensure_secondary_result()
        key = (
            id(primary.hwc), id(secondary.hwc),
            primary.hwc.shape, secondary.hwc.shape,
            primary.layout, secondary.layout,
            primary.frame, secondary.frame,
            self.settings.complex_mode,
            self.settings.compare_data_range,
            self.settings.compare_ergas_ratio,
        )
        if self._metrics_key == key and self._metrics is not None:
            return self._metrics
        self._metrics = compute_cube_metrics(
            primary.hwc,
            secondary.hwc,
            self.settings.compare_data_range,
            self.settings.compare_ergas_ratio,
        )
        self._metrics_key = key
        return self._metrics

    def invalidate(self):
        """渲染参数变化后由 GUI 调用，强制下次重新渲染 B 图与指标。"""
        self._secondary_key = None
        self._metrics_key = None

    def display_pair(self) -> tuple[np.ndarray, np.ndarray, np.ndarray | None]:
        """返回用于显示的 (A, B, 残差)；共享色阶以 A 的物理区间为基准。"""
        primary = self._primary_render()
        if primary is None:
            raise RuntimeError("尚未加载 A 图")
        secondary = self._ensure_secondary_result()
        image_a = primary.image
        image_b = secondary.image
        lo_a, hi_a = primary.display_range or (0.0, 1.0)
        lo_b, hi_b = secondary.display_range or (0.0, 1.0)
        if self.settings.compare_shared_scale:
            span_a = hi_a - lo_a if hi_a > lo_a else 1.0
            span_b = hi_b - lo_b if hi_b > lo_b else 1.0
            # 先把 B 归一化图还原到物理值，再按 A 区间映射；NaN/Inf 保持 0。
            restored = np.where(
                np.isfinite(image_b), image_b * span_b + lo_b, np.nan
            )
            image_b = np.nan_to_num(
                (restored - lo_a) / span_a, nan=0.0, posinf=1.0, neginf=0.0
            )
            image_b = np.clip(image_b, 0.0, 1.0)

        diff = None
        if self.settings.compare_mode == "DIFF" and primary.hwc.shape == secondary.hwc.shape:
            diff = compute_diff_map(
                primary.hwc, secondary.hwc, self.settings.compare_diff_gain
            )
        return image_a, image_b, diff

    def metrics_text(self) -> str:
        metrics = self.metrics()
        if metrics is None:
            return ""
        def fmt(value, digits=4):
            if value is None:
                return "N/A"
            if np.isnan(value):
                return "N/A"
            if np.isinf(value):
                return "∞"
            return f"{value:.{digits}f}"

        return "\n".join([
            "| 指标 | 数值 |",
            "| --- | --- |",
            f"| RMSE | {fmt(metrics.rmse, 6)} |",
            f"| MAE | {fmt(metrics.mae, 6)} |",
            f"| PSNR (dB) | {fmt(metrics.psnr)} |",
            f"| SSIM | {fmt(metrics.ssim, 6)} |",
            f"| SAM (°) | {fmt(metrics.sam_deg)} |",
            f"| ERGAS | {fmt(metrics.ergas)} |",
            f"| Data Range | {fmt(metrics.data_range, 6)} |",
            f"| Valid Pixels | {metrics.valid_pixels}/{metrics.total_pixels} |",
        ])
