"""双图对比画布：并排联动、卷帘与残差热力图。

使用单一 QWidget + QPainter 绘制，A/B 共享同一缩放与平移变换，
从根源上保证视图同步；不引入额外依赖。
"""

import numpy as np
from PySide6.QtCore import Qt, Signal
from PySide6.QtGui import QMouseEvent, QPainter, QPixmap, QWheelEvent
from PySide6.QtWidgets import QWidget

import config
from app.utils import qt_image as image_utils


class CompareViewer(QWidget):
    probe_changed = Signal(str)
    fit_requested = Signal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setMinimumSize(320, 240)
        self.setMouseTracking(True)
        self.setFocusPolicy(Qt.FocusPolicy.StrongFocus)
        self.setCursor(Qt.CursorShape.CrossCursor)

        self._pix_a = QPixmap()
        self._pix_b = QPixmap()
        self._pix_diff = QPixmap()
        self._mode = config.COMPARE_MODE
        self._split_ratio = 0.5
        self._zoom = 1.0
        self._offset_x = 0.0
        self._offset_y = 0.0
        self._hover: tuple[int, int] | None = None
        self._dragging = False
        self._divider_dragging = False
        self._last_pos = None

    # ----------------------------------------------------------
    # 图像更新
    # ----------------------------------------------------------

    def set_images(self, image_a, image_b, diff=None, colormap: str = "gray"):
        self._pix_a = image_utils.ndarray_to_pixmap(image_a, colormap)
        self._pix_b = image_utils.ndarray_to_pixmap(image_b, colormap)
        if diff is None:
            self._pix_diff = QPixmap()
        else:
            self._pix_diff = image_utils.ndarray_to_pixmap(
                diff, config.COMPARE_DIFF_COLORMAP
            )
        self.updateGeometry()
        self.update()

    def set_mode(self, mode: str):
        self._mode = mode
        self.fit()
        self.update()

    def set_split_ratio(self, ratio: float):
        self._split_ratio = max(0.0, min(1.0, float(ratio)))
        self.update()

    def clear(self):
        self._pix_a = QPixmap()
        self._pix_b = QPixmap()
        self._pix_diff = QPixmap()
        self._hover = None
        self.update()

    def has_images(self) -> bool:
        return not self._pix_a.isNull() and not self._pix_b.isNull()

    # ----------------------------------------------------------
    # 缩放
    # ----------------------------------------------------------

    def fit(self):
        if not self.has_images():
            return
        widths = self._pix_a.width() * (2 if self._mode == "SIDE_BY_SIDE" else 1)
        height = max(self._pix_a.height(), self._pix_b.height())
        if min(widths, height) <= 0:
            return
        self._zoom = max(
            config.MIN_ZOOM,
            min(1.0, (self.width() - 24) / widths, (self.height() - 24) / height),
        )
        self._offset_x = (self.width() - widths * self._zoom) / 2
        self._offset_y = (self.height() - height * self._zoom) / 2
        self.update()

    def set_zoom(self, zoom: float):
        if not self.has_images():
            return
        self._zoom = max(config.MIN_ZOOM, min(config.MAX_ZOOM, zoom))
        self.update()

    def zoom_in(self):
        self.set_zoom(self._zoom * 1.25)

    def zoom_out(self):
        self.set_zoom(self._zoom * 0.8)

    # ----------------------------------------------------------
    # 绘制
    # ----------------------------------------------------------

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.fillRect(self.rect(), Qt.GlobalColor.darkGray)
        if not self.has_images():
            painter.end()
            return
        painter.translate(self._offset_x, self._offset_y)
        painter.scale(self._zoom, self._zoom)

        if self._mode == "SIDE_BY_SIDE":
            painter.drawPixmap(0, 0, self._pix_a)
            painter.drawPixmap(self._pix_a.width(), 0, self._pix_b)
        elif self._mode == "SWIPE":
            painter.drawPixmap(0, 0, self._pix_a)
            split = self._pix_a.width() * self._split_ratio
            clip = self._pix_a.rect()
            clip.setLeft(int(split))
            painter.save()
            painter.setClipRect(clip)
            painter.drawPixmap(0, 0, self._pix_b)
            painter.restore()
            painter.setPen(Qt.GlobalColor.white)
            painter.drawLine(int(split), 0, int(split), self._pix_a.height())
        else:
            target = self._pix_diff if not self._pix_diff.isNull() else self._pix_a
            painter.drawPixmap(0, 0, target)

        if self._hover is not None:
            x, y = self._hover
            painter.setPen(Qt.GlobalColor.red)
            painter.drawLine(x - 8, y, x + 8, y)
            painter.drawLine(x, y - 8, x, y + 8)
        painter.end()

    def _to_image_point(self, pos) -> tuple[int, int]:
        x = int((pos.x() - self._offset_x) / self._zoom)
        y = int((pos.y() - self._offset_y) / self._zoom)
        width = self._pix_a.width() * (2 if self._mode == "SIDE_BY_SIDE" else 1)
        if 0 <= x < width and 0 <= y < self._pix_a.height():
            return x, y
        return -1, -1

    # ----------------------------------------------------------
    # 鼠标交互
    # ----------------------------------------------------------

    def wheelEvent(self, event: QWheelEvent):
        self.set_zoom(self._zoom * (1.25 if event.angleDelta().y() > 0 else 0.8))

    def mousePressEvent(self, event: QMouseEvent):
        self._last_pos = event.position()
        if self._mode == "SWIPE" and self.has_images():
            split_x = self._offset_x + self._pix_a.width() * self._split_ratio * self._zoom
            if abs(event.position().x() - split_x) < 12 and 0 <= event.position().y() <= self.height():
                self._divider_dragging = True
                return
        self._dragging = True

    def mouseMoveEvent(self, event: QMouseEvent):
        if self._divider_dragging and self.has_images():
            ratio = (
                (event.position().x() - self._offset_x)
                / (self._pix_a.width() * self._zoom)
            )
            self._split_ratio = max(0.0, min(1.0, ratio))
            self.update()
            return
        if self._dragging and self._last_pos is not None:
            self._offset_x += event.position().x() - self._last_pos.x()
            self._offset_y += event.position().y() - self._last_pos.y()
            self._last_pos = event.position()
            self.update()
            return
        x, y = self._to_image_point(event.position())
        if x < 0:
            self._hover = None
            self.probe_changed.emit("")
        else:
            self._hover = (x, y)
            self.probe_changed.emit(f"对比视图坐标: ({x}, {y})")
        self.update()

    def mouseReleaseEvent(self, event: QMouseEvent):
        self._dragging = False
        self._divider_dragging = False
        self._last_pos = None

    def mouseDoubleClickEvent(self, event: QMouseEvent):
        self.fit()
        self.fit_requested.emit()

    def keyPressEvent(self, event):
        if event.key() == Qt.Key.Key_1:
            self.set_zoom(1.0)
        elif event.key() in (Qt.Key.Key_0, Qt.Key.Key_F):
            self.fit()
        else:
            super().keyPressEvent(event)
