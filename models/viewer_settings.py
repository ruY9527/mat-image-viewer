"""查看器动态参数模型

所有运行时可修改的参数集中在此 dataclass 中，
GUI 只负责修改字段，渲染统一通过 ImageProcessor。
"""

from dataclasses import dataclass

import config


@dataclass
class ViewerSettings:
    dimension_mode: str = config.DIMENSION_MODE

    band_index: int = config.BAND_INDEX

    display_mode: str = config.DISPLAY_MODE

    red_band: int = config.RED_BAND
    green_band: int = config.GREEN_BAND
    blue_band: int = config.BLUE_BAND

    normalize: bool = config.NORMALIZE
    normalize_mode: str = config.NORMALIZE_MODE

    colormap: str = config.COLORMAP

    auto_resize: bool = config.AUTO_RESIZE
    output_width: int = config.OUTPUT_WIDTH
    output_height: int = config.OUTPUT_HEIGHT

    interpolation: str = config.INTERPOLATION

    show_axis: bool = config.SHOW_AXIS
    show_title: bool = config.SHOW_TITLE
    show_colorbar: bool = config.SHOW_COLORBAR

    zoom: float = config.DEFAULT_ZOOM
