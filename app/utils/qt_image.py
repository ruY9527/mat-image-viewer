"""Qt 图像转换工具（GUI 层）。

纯数值转换保留在 ``utils/image_utils``；本模块负责 NumPy → QImage/QPixmap
与图片落盘，确保 ``core/`` / ``models/`` / ``utils/`` 不依赖 PySide6。
"""

from pathlib import Path

import numpy as np
from PySide6.QtGui import QImage, QPixmap

from utils.image_utils import apply_colormap, to_uint8


def ndarray_to_qimage(image: np.ndarray, colormap: str = "gray") -> QImage:
    """渲染结果 → QImage：单波段按 colormap 映射，RGB 合成图直接使用。"""
    if image.ndim == 2:
        rgb = apply_colormap(image, colormap)
    else:
        rgb = to_uint8(image)

    rgb = np.ascontiguousarray(rgb)
    h, w, _ = rgb.shape
    bytes_per_line = 3 * w
    qimage = QImage(rgb.data, w, h, bytes_per_line, QImage.Format.Format_RGB888)
    # copy() 防止 numpy 数组释放后 QImage 悬空。
    return qimage.copy()


def ndarray_to_pixmap(image: np.ndarray, colormap: str = "gray") -> QPixmap:
    return QPixmap.fromImage(ndarray_to_qimage(image, colormap))


def save_image(image: np.ndarray, path, colormap: str = "gray") -> None:
    """按扩展名保存当前渲染结果（PNG / JPG / BMP / TIFF）。"""
    target = Path(path)
    qimage = ndarray_to_qimage(image, colormap)
    if not qimage.save(str(target)):
        raise IOError(f"图片保存失败: {target}（不支持的格式或路径不可写）")
