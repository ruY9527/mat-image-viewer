"""图像渲染控制器

持有当前 MatFile / 当前变量 / ViewerSettings，
统一调用 ImageProcessor 渲染，并向 GUI 提供结果与像素查询。
"""

import numpy as np

from core.dimension_detector import DimensionError
from core.image_processor import ImageProcessor, RenderResult
from core.spectrum_analyzer import (
    detect_wavelength_candidates,
    extract_point_spectrum,
    extract_roi_spectrum,
)
from models.mat_file import MatFile
from models.mat_variable import MatVariable
from models.viewer_settings import ViewerSettings


class ImageController:
    def __init__(self, settings: ViewerSettings):
        self.settings = settings
        self._processor = ImageProcessor()
        self._mat_file: MatFile | None = None
        self._variable: MatVariable | None = None
        self._result: RenderResult | None = None

    # ----------------------------------------------------------
    # 数据状态
    # ----------------------------------------------------------

    @property
    def mat_file(self) -> MatFile | None:
        return self._mat_file

    @property
    def variable(self) -> MatVariable | None:
        return self._variable

    @property
    def result(self) -> RenderResult | None:
        return self._result

    def set_mat_file(self, mat_file: MatFile):
        self._mat_file = mat_file
        self._variable = None
        self._result = None

    def select_variable(self, name: str) -> MatVariable:
        if self._mat_file is None:
            raise RuntimeError("尚未加载 MAT 文件")
        self._variable = self._mat_file.get_variable(name)
        self._result = None
        return self._variable

    # ----------------------------------------------------------
    # 渲染
    # ----------------------------------------------------------

    def channel_count(self) -> int:
        if self._variable is None:
            return 1
        data = np.squeeze(self._variable.data)
        if data.ndim <= 2:
            return 1
        try:
            return self._processor.channel_count(data, self.settings.dimension_mode)
        except DimensionError:
            return 1

    def frame_count(self) -> int:
        if self._variable is None:
            return 1
        return self._processor.frame_count(self._variable.data)

    def render(self) -> RenderResult:
        """按当前 ViewerSettings 渲染当前变量"""
        if self._variable is None:
            raise RuntimeError("尚未选择变量")
        self._result = self._processor.render(self._variable.data, self.settings)
        return self._result

    # ----------------------------------------------------------
    # 像素查询 / 光谱
    # ----------------------------------------------------------

    def map_display_to_source(self, x: int, y: int) -> tuple[int, int]:
        """将 Resize 后的显示坐标映射到原始 HWC 坐标并限制边界。"""
        if self._result is None or x < 0 or y < 0:
            return -1, -1
        render_h, render_w = self._result.image.shape[:2]
        orig_h, orig_w = self._result.hwc.shape[:2]
        if min(render_h, render_w, orig_h, orig_w) <= 0:
            return -1, -1
        src_x = int(x * orig_w / render_w)
        src_y = int(y * orig_h / render_h)
        src_x = max(0, min(orig_w - 1, src_x))
        src_y = max(0, min(orig_h - 1, src_y))
        return src_x, src_y

    def pixel_info(self, x: int, y: int) -> str:
        """Pixel Inspector 文本，坐标与取值始终对应原始数据。"""
        x_src, y_src = self.map_display_to_source(x, y)
        if x_src < 0:
            return ""
        hwc = self._result.hwc
        display = f"  (disp: {x},{y})" if (x_src, y_src) != (x, y) else ""

        if self._result.is_rgb:
            r, g, b = self._result.bands_used
            values = hwc[y_src, x_src, [r, g, b]]
            return (
                f"X={x_src}  Y={y_src}{display}  "
                f"R[{r}]={values[0]:.4g}  G[{g}]={values[1]:.4g}  B[{b}]={values[2]:.4g}"
            )
        band = self._result.band
        value = hwc[y_src, x_src, band]
        suffix = ""
        if self._result.raw_hwc is not None and not self._result.is_rgb:
            raw = self._result.raw_hwc[y_src, x_src, band]
            suffix = (
                f"  Z={float(np.real(raw)):.4g}{float(np.imag(raw)):+.4g}i"
                f"  [{self._result.complex_mode}={float(value):.6g}]"
            )
        if self._result.channels > 1:
            return (
                f"X={x_src}  Y={y_src}{display}  "
                f"Band={band}  Value={float(value):.6g}{suffix}"
            )
        return (
            f"X={x_src}  Y={y_src}{display}  "
            f"Value={float(value):.6g}{suffix}"
        )

    def spectrum_at(self, x: int, y: int) -> np.ndarray | None:
        """返回显示坐标对应原始像素的光谱；非多波段数据返回 None"""
        if self._result is None or self._result.channels < 2:
            return None
        x_src, y_src = self.map_display_to_source(x, y)
        if x_src < 0:
            return None
        return self._result.hwc[y_src, x_src, :].astype(np.float64)

    # ----------------------------------------------------------
    # 光谱 / 波长
    # ----------------------------------------------------------

    def point_spectrum(self, x_src: int, y_src: int) -> np.ndarray | None:
        if self._result is None:
            return None
        return extract_point_spectrum(self._result.hwc, x_src, y_src)

    def roi_spectrum(self, x0: int, y0: int, x1: int, y1: int) -> dict | None:
        if self._result is None:
            return None
        return extract_roi_spectrum(self._result.hwc, x0, y0, x1, y1)

    def current_band_data(self) -> np.ndarray | None:
        """当前显示波段的原始 HWC 数据，供直方图与自动区间填充。"""
        if self._result is None:
            return None
        if self._result.is_rgb:
            r, g, b = self._result.bands_used
            return np.concatenate([
                self._result.hwc[..., index].ravel() for index in (r, g, b)
            ])
        return self._result.hwc[..., self._result.band]

    def wavelength_candidates(self):
        if self._mat_file is None:
            return []
        return detect_wavelength_candidates(
            self._mat_file, max(1, self.channel_count())
        )
