"""Zoom Inset 数据模型（原图像素坐标，不依赖 Qt）。"""

from dataclasses import dataclass


@dataclass
class InsetBox:
    id: int
    x0: float
    y0: float
    x1: float
    y1: float
    corner: str = "bottom-right"
    scaleRatio: float = 0.32
    borderColor: str = "#ef4444"
    borderWidth: int = 2
    interpolation: str = "nearest"
    showConnector: bool = False
