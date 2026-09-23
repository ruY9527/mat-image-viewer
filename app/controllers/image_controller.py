"""图像渲染控制器

持有当前 MatFile / 当前变量 / ViewerSettings，
统一调用 ImageProcessor 渲染，并向 GUI 提供结果与像素查询。
"""

import numpy as np

from core.dimension_detector import DimensionError
from core.image_processor import ImageProcessor, RenderResult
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

    def render(self) -> RenderResult:
        """按当前 ViewerSettings 渲染当前变量"""
        if self._variable is None:
            raise RuntimeError("尚未选择变量")
        self._result = self._processor.render(self._variable.data, self.settings)
        return self._result

    # ----------------------------------------------------------
    # 像素查询 / 光谱
    # ----------------------------------------------------------

    def pixel_info(self, x: int, y: int) -> str:
        """Pixel Inspector 文本"""
        if self._result is None or x < 0 or y < 0:
            return ""
        hwc = self._result.hwc
        h, w = hwc.shape[:2]
        if not (0 <= x < w and 0 <= y < h):
            return ""

        if self._result.is_rgb:
            r, g, b = self._result.bands_used
            values = hwc[y, x, [r, g, b]]
            return (
                f"X={x}  Y={y}  "
                f"R[{r}]={values[0]:.4g}  G[{g}]={values[1]:.4g}  B[{b}]={values[2]:.4g}"
            )
        band = self._result.band
        value = hwc[y, x, band]
        if self._result.channels > 1:
            return f"X={x}  Y={y}  Band={band}  Value={float(value):.6g}"
        return f"X={x}  Y={y}  Value={float(value):.6g}"

    def spectrum_at(self, x: int, y: int) -> np.ndarray | None:
        """返回 (x, y) 像素的光谱曲线；非多波段数据返回 None"""
        if self._result is None or self._result.channels < 2:
            return None
        hwc = self._result.hwc
        h, w = hwc.shape[:2]
        if not (0 <= x < w and 0 <= y < h):
            return None
        return hwc[y, x, :].astype(np.float64)
