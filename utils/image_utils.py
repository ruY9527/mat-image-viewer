"""图像转换工具

将渲染后的 numpy 图像转换为 QImage / QPixmap 供 Qt 显示。
灰度图通过 matplotlib colormap 映射为 RGB。
"""

from functools import lru_cache

import numpy as np
from matplotlib import colormaps
from PySide6.QtGui import QImage, QPixmap


def to_uint8(image: np.ndarray) -> np.ndarray:
    """将图像安全转换为 uint8，并隔离 NaN/Inf。

    [0,1] 浮点映射到 [0,255]；[-1,1] 内的有符号浮点按
    ``(x + 1) * 127.5`` 映射，避免关闭归一化时负值全部变黑。
    其它范围保持原始截断语义。
    """
    img = np.asarray(image)
    if img.dtype == np.uint8:
        return img
    img = img.astype(np.float64)
    finite = img[np.isfinite(img)]
    if finite.size:
        lo = float(finite.min())
        hi = float(finite.max())
        if lo >= -1e-9 and hi <= 1.0 + 1e-9:
            img = img * 255.0
        elif lo >= -1.0 and hi <= 1.0:
            img = (img + 1.0) * 127.5
    img = np.nan_to_num(img, nan=0.0, posinf=255.0, neginf=0.0)
    return np.clip(img, 0, 255).astype(np.uint8)


@lru_cache(maxsize=32)
def _colormap_lut(colormap: str) -> np.ndarray:
    """生成并复用 256 级 RGB 查找表。"""
    cmap = colormaps.get_cmap(colormap)
    rgba = cmap(np.linspace(0.0, 1.0, 256))
    return np.ascontiguousarray((rgba[:, :3] * 255.0).astype(np.uint8))


def apply_colormap(gray: np.ndarray, colormap: str = "gray") -> np.ndarray:
    """将 (H, W) 灰度图通过缓存 LUT 映射为 (H, W, 3) uint8。"""
    return _colormap_lut(colormap)[to_uint8(gray)]


def ndarray_to_qimage(image: np.ndarray, colormap: str = "gray") -> QImage:
    """渲染结果 → QImage

    单波段 (H, W): 先按 colormap 映射为 RGB
    RGB (H, W, 3): 直接使用
    """
    if image.ndim == 2:
        rgb = apply_colormap(image, colormap)
    else:
        rgb = to_uint8(image)

    rgb = np.ascontiguousarray(rgb)
    h, w, _ = rgb.shape
    bytes_per_line = 3 * w
    qimage = QImage(rgb.data, w, h, bytes_per_line, QImage.Format.Format_RGB888)
    # copy() 防止 numpy 数组释放后 QImage 悬空
    return qimage.copy()


def ndarray_to_pixmap(image: np.ndarray, colormap: str = "gray") -> QPixmap:
    return QPixmap.fromImage(ndarray_to_qimage(image, colormap))


def save_image(image: np.ndarray, path, colormap: str = "gray") -> None:
    """将当前渲染结果保存为图片文件（PNG / JPG / BMP / TIFF，按扩展名）。

    与屏幕显示使用同一套转换流程，保证所见即所得：
    单波段按当前 colormap 映射为彩色，RGB 合成图直接保存。
    """
    from pathlib import Path

    path = Path(path)
    qimage = ndarray_to_qimage(image, colormap)
    if not qimage.save(str(path)):
        raise IOError(f"图片保存失败: {path}（不支持的格式或路径不可写）")
