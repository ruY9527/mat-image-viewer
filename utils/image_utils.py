"""纯数值图像转换工具（不依赖 Qt / PySide6）。

灰度图通过 matplotlib colormap 映射为 RGB；Qt 相关的 QImage / QPixmap
转换位于 ``app/utils/qt_image.py``。
"""

from functools import lru_cache

import numpy as np
from matplotlib import colormaps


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
