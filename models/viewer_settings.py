"""查看器动态参数模型

所有运行时可修改的参数集中在此 dataclass 中，
GUI 只负责修改字段，渲染统一通过 ImageProcessor。
"""

from dataclasses import dataclass, field

import config
from models.inset import InsetBox


@dataclass
class ViewerSettings:
    dimension_mode: str = config.DIMENSION_MODE

    band_index: int = config.BAND_INDEX
    frame_index: int = config.FRAME_INDEX

    display_mode: str = config.DISPLAY_MODE

    red_band: int = config.RED_BAND
    green_band: int = config.GREEN_BAND
    blue_band: int = config.BLUE_BAND

    normalize: bool = config.NORMALIZE
    normalize_mode: str = config.NORMALIZE_MODE
    percentile_low: float = config.PERCENTILE_LOW
    percentile_high: float = config.PERCENTILE_HIGH
    manual_min: float | None = config.MANUAL_MIN
    manual_max: float | None = config.MANUAL_MAX
    gamma: float = config.GAMMA

    # 复数数组投影方式（仅对复数变量生效）
    complex_mode: str = config.COMPLEX_MODE

    colormap: str = config.COLORMAP

    auto_resize: bool = config.AUTO_RESIZE
    output_width: int = config.OUTPUT_WIDTH
    output_height: int = config.OUTPUT_HEIGHT

    interpolation: str = config.INTERPOLATION

    show_axis: bool = config.SHOW_AXIS
    show_title: bool = config.SHOW_TITLE
    show_colorbar: bool = config.SHOW_COLORBAR

    zoom: float = config.DEFAULT_ZOOM

    # 双图对比配置
    compare_enabled: bool = False
    compare_mode: str = config.COMPARE_MODE
    compare_shared_scale: bool = config.COMPARE_SHARED_SCALE
    compare_diff_gain: float = config.COMPARE_DIFF_GAIN
    compare_data_range: float | None = config.COMPARE_DATA_RANGE
    compare_ergas_ratio: float = config.COMPARE_ERGAS_RATIO

    # 论文局部放大框（原图坐标；不属于核心数值渲染缓存键）
    insets_enabled: bool = config.INSET_ENABLED
    insets: list[InsetBox] = field(default_factory=list)
