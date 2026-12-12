"""轻量 QPainter 直方图：256-bin、Log Y、拉伸区间竖线。"""

import numpy as np
from PySide6.QtCore import Qt
from PySide6.QtGui import QColor, QPainter, QPen, QPixmap
from PySide6.QtWidgets import QCheckBox, QLabel, QVBoxLayout, QWidget


class HistogramWidget(QWidget):
    def __init__(self, parent=None):
        super().__init__(parent)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(4, 4, 4, 4)
        self.canvas = QLabel()
        self.canvas.setMinimumHeight(110)
        self.chk_log = QCheckBox("Log Y")
        self.chk_log.toggled.connect(self._redraw)
        layout.addWidget(self.canvas, stretch=1)
        layout.addWidget(self.chk_log)

        self._hist = None
        self._histogram: dict | None = None
        self._range: tuple[float, float] | None = None

    def set_histogram(self, histogram: dict | None, display_range=None):
        self._hist = histogram
        self._histogram = histogram
        self._range = display_range
        self._redraw()

    def clear(self):
        self._hist = None
        self.canvas.clear()

    def _redraw(self):
        width = max(220, self.width() - 12)
        height = max(110, self.height() - 34)
        pixmap = QPixmap(width, height)
        pixmap.fill(QColor("#101820"))
        painter = QPainter(pixmap)
        if not self._hist:
            painter.setPen(QColor("#778899"))
            painter.drawText(pixmap.rect(), Qt.AlignmentFlag.AlignCenter, "No histogram")
            painter.end()
            self.canvas.setPixmap(pixmap)
            return

        counts = np.asarray(self._hist["counts"], dtype=np.float64)
        lo, hi = float(self._hist["lo"]), float(self._hist["hi"])
        values = np.log1p(counts) if self.chk_log.isChecked() else counts
        peak = float(values.max()) if values.size else 1.0
        peak = peak if peak > 0 else 1.0
        bottom = height - 18
        usable = bottom - 4
        bar_width = width / max(1, len(values))
        painter.setPen(Qt.PenStyle.NoPen)
        painter.setBrush(QColor("#5ec8b0"))
        for index, value in enumerate(values):
            bar_h = int(value / peak * usable)
            if bar_h > 0:
                painter.drawRect(int(index * bar_width), bottom - bar_h, max(1, int(bar_width) + 1), bar_h)
        painter.setPen(QPen(QColor("#8fb8b1")))
        painter.drawLine(0, bottom, width, bottom)

        if self._range and hi > lo:
            span = hi - lo
            for value in self._range:
                x = int((value - lo) / span * (width - 1))
                painter.setPen(QPen(QColor("#f43f5e")))
                painter.drawLine(x, 0, x, bottom)
        painter.end()
        self.canvas.setPixmap(pixmap)

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self._redraw()
