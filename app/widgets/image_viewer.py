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
from PySide6.QtGui import QMouseEvent, QPainter, QPixmap, QWheelEvent
from PySide6.QtWidgets import QGraphicsPixmapItem, QGraphicsScene, QGraphicsView

import config
from utils import image_utils


class ImageViewer(QGraphicsView):
    pixel_hovered = Signal(int, int)    # (x, y)，越界为 (-1, -1)
    pixel_clicked = Signal(int, int)    # 右键点击的像素坐标
    fit_requested = Signal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self._scene = QGraphicsScene(self)
        self._pixmap_item = QGraphicsPixmapItem()
        self._scene.addItem(self._pixmap_item)
        self.setScene(self._scene)

        self._zoom = config.DEFAULT_ZOOM
        self._image_size = (0, 0)  # (width, height)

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
        super().mouseMoveEvent(event)

    def mousePressEvent(self, event: QMouseEvent):
        if event.button() == Qt.MouseButton.RightButton:
            x, y = self._to_pixel(event.position())
            if x >= 0:
                self.pixel_clicked.emit(x, y)
                return
        super().mousePressEvent(event)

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
