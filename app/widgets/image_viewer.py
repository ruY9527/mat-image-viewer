"""图像显示组件

基于 QGraphicsView:
    - 滚轮缩放 (MIN_ZOOM ~ MAX_ZOOM)
    - 左键拖动平移
    - 双击 Fit 适应窗口
    - 鼠标移动 → Pixel Inspector 信号
    - 右键点击 → 像素选择信号（用于光谱曲线）
"""

import numpy as np
from PySide6.QtCore import Qt, Signal
from PySide6.QtGui import QColor, QMouseEvent, QPainter, QPen, QPixmap, QWheelEvent
from PySide6.QtWidgets import (
    QGraphicsLineItem,
    QGraphicsPixmapItem,
    QGraphicsRectItem,
    QGraphicsScene,
    QGraphicsTextItem,
    QGraphicsView,
)

import config
from app.utils import qt_image as image_utils


class ImageViewer(QGraphicsView):
    pixel_hovered = Signal(int, int)    # (x, y)，越界为 (-1, -1)
    pixel_clicked = Signal(int, int)    # 右键点击的像素坐标
    roi_selected = Signal(int, int, int, int)  # 框选 ROI（显示坐标）
    inset_selected = Signal(int, int, int, int)  # 局部放大框（显示坐标）
    fit_requested = Signal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self._scene = QGraphicsScene(self)
        self._pixmap_item = QGraphicsPixmapItem()
        self._scene.addItem(self._pixmap_item)
        self.setScene(self._scene)

        self._zoom = config.DEFAULT_ZOOM
        self._image_size = (0, 0)  # (width, height)
        self._marker_items = []
        self._roi_mode = False
        self._inset_mode = False
        self._roi_start = None
        self._roi_preview = None
        self._roi_items = []

        self.setRenderHints(
            QPainter.RenderHint.SmoothPixmapTransform
            | QPainter.RenderHint.Antialiasing
        )
        self.setDragMode(QGraphicsView.DragMode.ScrollHandDrag)
        self.setTransformationAnchor(QGraphicsView.ViewportAnchor.AnchorUnderMouse)
        self.setMouseTracking(True)
        self.setBackgroundBrush(Qt.GlobalColor.darkGray)

    # ----------------------------------------------------------
    # 图像更新
    # ----------------------------------------------------------

    def set_image(self, image: np.ndarray, colormap: str = "gray"):
        """更新显示图像，保持当前缩放"""
        pixmap = image_utils.ndarray_to_pixmap(image, colormap)
        self._pixmap_item.setPixmap(pixmap)
        self._image_size = (pixmap.width(), pixmap.height())
        self._scene.setSceneRect(self._pixmap_item.boundingRect())

    def show_image(self, image: np.ndarray, colormap: str = "gray"):
        """更新显示图像并重置为适应窗口（切换变量/文件时使用）"""
        self.set_image(image, colormap)
        self.fit()

    def clear(self):
        """清空图像，避免无可显示变量时残留上一幅图。"""
        self._pixmap_item.setPixmap(QPixmap())
        self._image_size = (0, 0)
        self._scene.setSceneRect(self._pixmap_item.boundingRect())
        self.set_markers([])

    def set_markers(self, markers: list):
        """绘制采样点十字准星与编号：(x, y, label, color)。"""
        for item in self._marker_items:
            self._scene.removeItem(item)
        self._marker_items.clear()
        for x, y, label, color in markers:
            pen = QPen(QColor(color))
            pen.setWidthF(1.0)
            horizontal = QGraphicsLineItem(x - 8, y, x + 8, y)
            vertical = QGraphicsLineItem(x, y - 8, x, y + 8)
            horizontal.setPen(pen)
            vertical.setPen(pen)
            text = QGraphicsTextItem(label)
            text.setDefaultTextColor(QColor(color))
            text.setPos(x + 10, y - 18)
            self._scene.addItem(horizontal)
            self._scene.addItem(vertical)
            self._scene.addItem(text)
            self._marker_items.extend((horizontal, vertical, text))

    def set_roi_mode(self, enabled: bool):
        self._roi_mode = bool(enabled)
        self._update_drag_mode()

    def set_inset_mode(self, enabled: bool):
        self._inset_mode = bool(enabled)
        self._update_drag_mode()

    def _update_drag_mode(self):
        selecting = self._roi_mode or self._inset_mode
        self.setDragMode(
            QGraphicsView.DragMode.NoDrag if selecting
            else QGraphicsView.DragMode.ScrollHandDrag
        )

    def set_roi_rects(self, rects: list):
        """叠加 ROI 矩形：(x0, y0, x1, y1, color)。"""
        for item in self._roi_items:
            self._scene.removeItem(item)
        self._roi_items.clear()
        for x0, y0, x1, y1, color in rects:
            rect = QGraphicsRectItem(
                min(x0, x1), min(y0, y1), abs(x1 - x0), abs(y1 - y0)
            )
            rect.setPen(QPen(QColor(color)))
            self._scene.addItem(rect)
            self._roi_items.append(rect)

    # ----------------------------------------------------------
    # 缩放
    # ----------------------------------------------------------

    @property
    def zoom(self) -> float:
        return self._zoom

    def set_zoom(self, zoom: float):
        zoom = max(config.MIN_ZOOM, min(config.MAX_ZOOM, zoom))
        factor = zoom / self._zoom
        self._zoom = zoom
        self.scale(factor, factor)

    def reset_zoom(self):
        """恢复 1:1 像素缩放（以画面中心为锚点）。"""
        if self._pixmap_item.pixmap().isNull():
            return
        anchor = QGraphicsView.ViewportAnchor.AnchorViewCenter
        self.setTransformationAnchor(anchor)
        self.resetTransform()
        self._zoom = 1.0
        self.setTransformationAnchor(
            QGraphicsView.ViewportAnchor.AnchorUnderMouse
        )

    def zoom_in(self):
        self.set_zoom(self._zoom * 1.25)

    def zoom_out(self):
        self.set_zoom(self._zoom * 0.8)

    def wheelEvent(self, event: QWheelEvent):
        if self._pixmap_item.pixmap().isNull():
            return
        factor = 1.25 if event.angleDelta().y() > 0 else 0.8
        self.set_zoom(self._zoom * factor)

    def fit(self):
        if self._pixmap_item.pixmap().isNull():
            return
        self.resetTransform()
        self.fitInView(self._pixmap_item, Qt.AspectRatioMode.KeepAspectRatio)
        self._zoom = self.transform().m11()
        self._zoom = max(config.MIN_ZOOM, min(config.MAX_ZOOM, self._zoom))

    # ----------------------------------------------------------
    # 鼠标交互
    # ----------------------------------------------------------

    def mouseDoubleClickEvent(self, event: QMouseEvent):
        self.fit()
        self.fit_requested.emit()
        super().mouseDoubleClickEvent(event)

    def mouseMoveEvent(self, event: QMouseEvent):
        x, y = self._to_pixel(event.position())
        self.pixel_hovered.emit(x, y)
        if self._roi_start is not None and self._roi_preview is not None and x >= 0:
            x0, y0 = self._roi_start
            self._roi_preview.setRect(
                min(x0, x), min(y0, y), abs(x - x0), abs(y - y0)
            )
            return
        super().mouseMoveEvent(event)

    def mousePressEvent(self, event: QMouseEvent):
        if event.button() == Qt.MouseButton.RightButton:
            x, y = self._to_pixel(event.position())
            if x >= 0:
                self.pixel_clicked.emit(x, y)
                return
        if (self._roi_mode or self._inset_mode) and event.button() == Qt.MouseButton.LeftButton:
            x, y = self._to_pixel(event.position())
            if x >= 0:
                self._roi_start = (x, y)
                self._roi_preview = QGraphicsRectItem(x, y, 1, 1)
                color = "#22c55e" if self._inset_mode else "#f43f5e"
                self._roi_preview.setPen(QPen(QColor(color)))
                self._scene.addItem(self._roi_preview)
                return
        super().mousePressEvent(event)

    def mouseReleaseEvent(self, event: QMouseEvent):
        if self._roi_start is not None:
            x, y = self._to_pixel(event.position())
            if x >= 0:
                x0, y0 = self._roi_start
                if self._inset_mode:
                    self.inset_selected.emit(x0, y0, x, y)
                else:
                    self.roi_selected.emit(x0, y0, x, y)
            if self._roi_preview is not None:
                self._scene.removeItem(self._roi_preview)
                self._roi_preview = None
            self._roi_start = None
            return
        super().mouseReleaseEvent(event)

    def leaveEvent(self, event):
        self.pixel_hovered.emit(-1, -1)
        super().leaveEvent(event)

    def _to_pixel(self, pos) -> tuple:
        if self._pixmap_item.pixmap().isNull():
            return -1, -1
        scene_pos = self.mapToScene(int(pos.x()), int(pos.y()))
        x = int(scene_pos.x())
        y = int(scene_pos.y())
        w, h = self._image_size
        if 0 <= x < w and 0 <= y < h:
            return x, y
        return -1, -1
