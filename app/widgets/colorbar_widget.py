"""单波段 Colorbar：按当前 Colormap LUT 绘制竖向色条与刻度。"""

from PySide6.QtCore import Qt
from PySide6.QtGui import QColor, QFont, QPainter, QPen, QPixmap
from PySide6.QtWidgets import QLabel, QVBoxLayout, QWidget

from utils.image_utils import _colormap_lut


def _format_value(value: float) -> str:
    if value == 0:
        return "0"
    magnitude = abs(value)
    if 1e-3 <= magnitude < 1e4:
        return f"{value:.4g}"
    return f"{value:.2e}"


def compose_colorbar(
    pixmap: QPixmap,
    display_range: tuple[float, float] | None,
    colormap: str,
    bar_width: int = 72,
) -> QPixmap:
    """将 Colorbar 合成到导出图右侧；无有效区间时原样返回。"""
    if display_range is None or pixmap.isNull():
        return pixmap
    lo, hi = display_range
    if not hi > lo:
        return pixmap
    width = pixmap.width() + bar_width
    output = QPixmap(width, pixmap.height())
    output.fill(Qt.GlobalColor.white)
    painter = QPainter(output)
    painter.drawPixmap(0, 0, pixmap)
    lut = _colormap_lut(colormap)
    top, bottom = 28, pixmap.height() - 28
    for row in range(max(1, bottom - top)):
        index = int((1.0 - row / max(1, bottom - top - 1)) * (len(lut) - 1))
        red, green, blue = (int(channel) for channel in lut[index])
        painter.fillRect(
            pixmap.width() + 8, top + row, bar_width - 36, 1, QColor(red, green, blue)
        )
    pen = QPen(QColor("#333333"))
    painter.setPen(pen)
    font = QFont()
    font.setPointSize(8)
    painter.setFont(font)
    for value, y in ((hi, top), ((hi + lo) / 2, (top + bottom) // 2), (lo, bottom)):
        painter.drawText(pixmap.width() + bar_width - 26, y + 4, _format_value(value))
    painter.end()
    return output


class ColorbarWidget(QWidget):
    """右侧停靠栏中的轻量 Colorbar，随显示区间与 colormap 刷新。"""

    def __init__(self, parent=None):
        super().__init__(parent)
        self._range: tuple[float, float] | None = None
        self._colormap = "gray"
        layout = QVBoxLayout(self)
        layout.setContentsMargins(4, 4, 4, 4)
        self.title = QLabel("Colorbar")
        self.title.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.canvas = QLabel()
        self.canvas.setAlignment(Qt.AlignmentFlag.AlignCenter)
        layout.addWidget(self.title)
        layout.addWidget(self.canvas, stretch=1)

    def set_range(self, display_range: tuple[float, float] | None, colormap: str = "gray"):
        self._range = display_range
        self._colormap = colormap
        self._redraw()

    def clear(self):
        self._range = None
        self.canvas.clear()

    def _redraw(self):
        height = max(160, self.height() - 30)
        pixmap = QPixmap(96, height)
        pixmap.fill(Qt.GlobalColor.transparent)
        painter = QPainter(pixmap)
        if self._range is None:
            painter.setPen(QColor("#888888"))
            painter.drawText(pixmap.rect(), Qt.AlignmentFlag.AlignCenter, "N/A")
            painter.end()
            self.canvas.setPixmap(pixmap)
            return
        lo, hi = self._range
        lut = _colormap_lut(self._colormap)
        top, bottom = 16, height - 16
        bar_height = max(1, bottom - top)
        for row in range(bar_height):
            index = int((1.0 - row / max(1, bar_height - 1)) * (len(lut) - 1))
            red, green, blue = (int(channel) for channel in lut[index])
            painter.fillRect(8, top + row, 44, 1, QColor(red, green, blue))
        painter.setPen(QColor("#dddddd"))
        font = QFont()
        font.setPointSize(8)
        painter.setFont(font)
        for value, y in ((hi, top), ((hi + lo) / 2, (top + bottom) // 2), (lo, bottom)):
            painter.drawText(56, y + 4, _format_value(value))
        painter.end()
        self.canvas.setPixmap(pixmap)

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self._redraw()
