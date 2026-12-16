"""纯 NumPy 论文局部放大框合成。"""

from __future__ import annotations

import numpy as np

from models.inset import InsetBox

_CORNERS = {"bottom-right", "bottom-left", "top-right", "top-left"}


def _color(value: str) -> np.ndarray:
    text = str(value).strip().lstrip("#")
    if len(text) == 3:
        text = "".join(char * 2 for char in text)
    try:
        return np.asarray([int(text[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.uint8)
    except (ValueError, IndexError):
        return np.asarray([239, 68, 68], dtype=np.uint8)


def _rect(x0: float, y0: float, x1: float, y1: float, width: int, height: int):
    if width <= 0 or height <= 0:
        return 0, 0, 0, 0
    left, right = sorted((float(x0), float(x1)))
    top, bottom = sorted((float(y0), float(y1)))
    left = min(max(left, 0.0), float(width))
    right = min(max(right, 0.0), float(width))
    top = min(max(top, 0.0), float(height))
    bottom = min(max(bottom, 0.0), float(height))
    ix0, iy0 = int(np.floor(left)), int(np.floor(top))
    ix1, iy1 = int(np.ceil(right)), int(np.ceil(bottom))
    if width >= 2:
        ix0 = min(ix0, width - 2)
        ix1 = max(ix0 + 2, min(ix1, width))
    else:
        ix1 = width
    if height >= 2:
        iy0 = min(iy0, height - 2)
        iy1 = max(iy0 + 2, min(iy1, height))
    else:
        iy1 = height
    return ix0, iy0, ix1, iy1


def resize_rgb(rgb: np.ndarray, width: int, height: int, interpolation: str = "nearest") -> np.ndarray:
    """以像素中心规则缩放 RGB，nearest/bilinear 与 Web 共用同一语义。"""
    source = np.asarray(rgb, dtype=np.uint8)
    src_h, src_w = source.shape[:2]
    width, height = max(1, int(width)), max(1, int(height))
    if src_w == 0 or src_h == 0:
        return np.zeros((height, width, 3), dtype=np.uint8)
    if (src_w, src_h) == (width, height):
        return source.copy()
    xs = (np.arange(width, dtype=np.float64) + 0.5) * src_w / width - 0.5
    ys = (np.arange(height, dtype=np.float64) + 0.5) * src_h / height - 0.5
    xs = np.clip(xs, 0, src_w - 1)
    ys = np.clip(ys, 0, src_h - 1)
    if interpolation == "bilinear":
        x0 = np.floor(xs).astype(np.int64)
        y0 = np.floor(ys).astype(np.int64)
        x1 = np.minimum(x0 + 1, src_w - 1)
        y1 = np.minimum(y0 + 1, src_h - 1)
        wx = (xs - x0)[None, :, None]
        wy = (ys - y0)[:, None, None]
        top = source[y0[:, None], x0[None, :]].astype(np.float64) * (1 - wx)
        top += source[y0[:, None], x1[None, :]].astype(np.float64) * wx
        bottom = source[y1[:, None], x0[None, :]].astype(np.float64) * (1 - wx)
        bottom += source[y1[:, None], x1[None, :]].astype(np.float64) * wx
        return np.clip(np.rint(top * (1 - wy) + bottom * wy), 0, 255).astype(np.uint8)
    xi = np.clip(np.floor(xs + 0.5).astype(np.int64), 0, src_w - 1)
    yi = np.clip(np.floor(ys + 0.5).astype(np.int64), 0, src_h - 1)
    return source[yi[:, None], xi[None, :]].copy()


def _border(canvas: np.ndarray, rect, color: np.ndarray, thickness: int):
    x0, y0, x1, y1 = rect
    if x1 <= x0 or y1 <= y0:
        return
    thickness = max(1, min(int(thickness), 6))
    for offset in range(thickness):
        left, right = x0 + offset, x1 - offset
        top, bottom = y0 + offset, y1 - offset
        if left >= right or top >= bottom:
            break
        canvas[top, left:right] = color
        canvas[bottom - 1, left:right] = color
        canvas[top:bottom, left] = color
        canvas[top:bottom, right - 1] = color


def _dashed_line(canvas: np.ndarray, start, end, color: np.ndarray, thickness: int):
    x0, y0 = start
    x1, y1 = end
    steps = max(abs(x1 - x0), abs(y1 - y0), 1)
    xs = np.rint(np.linspace(x0, x1, steps + 1)).astype(int)
    ys = np.rint(np.linspace(y0, y1, steps + 1)).astype(int)
    height, width = canvas.shape[:2]
    for index, (x, y) in enumerate(zip(xs, ys)):
        if (index // 4) % 2:
            continue
        radius = max(0, int(thickness) // 2)
        xa, xb = max(0, x - radius), min(width, x + radius + 1)
        ya, yb = max(0, y - radius), min(height, y + radius + 1)
        canvas[ya:yb, xa:xb] = color


def compose_insets(
    rgb_uint8: np.ndarray,
    insets: list[InsetBox],
    source_size: tuple[int, int],
) -> np.ndarray:
    """在主图 RGB 副本上绘制源框、连接线与最近邻/双线性放大小窗。"""
    original = np.asarray(rgb_uint8)
    if original.ndim == 2:
        original = np.repeat(original[:, :, None], 3, axis=2)
    if original.ndim != 3 or original.shape[2] < 3:
        raise ValueError("rgb_uint8 必须为 (H, W, 3) 数组")
    rgb = np.nan_to_num(original[:, :, :3], nan=0, posinf=255, neginf=0)
    rgb = np.ascontiguousarray(np.clip(rgb, 0, 255).astype(np.uint8, copy=True))
    height, width = rgb.shape[:2]
    if not insets or width == 0 or height == 0:
        return rgb
    source_width, source_height = max(1, int(source_size[0])), max(1, int(source_size[1]))
    base = rgb.copy()
    for index, inset in enumerate(insets[:2]):
        source_rect = _rect(inset.x0, inset.y0, inset.x1, inset.y1, source_width, source_height)
        sx0, sy0, sx1, sy1 = source_rect
        if sx1 <= sx0 or sy1 <= sy0:
            continue
        rx0 = int(np.floor(sx0 * width / source_width))
        ry0 = int(np.floor(sy0 * height / source_height))
        rx1 = int(np.ceil(sx1 * width / source_width))
        ry1 = int(np.ceil(sy1 * height / source_height))
        display_rect = _rect(rx0, ry0, rx1, ry1, width, height)
        dx0, dy0, dx1, dy1 = display_rect
        crop = base[dy0:dy1, dx0:dx1]
        if crop.size == 0:
            continue
        ratio = float(inset.scaleRatio) if np.isfinite(inset.scaleRatio) else 0.32
        ratio = min(1.0, max(0.05, ratio))
        window_width = max(2, min(width, int(round(width * ratio))))
        window_height = max(2, int(round(window_width * crop.shape[0] / crop.shape[1])))
        window_height = min(height, window_height)
        if width < 32 or height < 32:
            window_width = max(1, min(window_width, width // 2))
            window_height = max(1, min(window_height, height // 2))
        corner = inset.corner if inset.corner in _CORNERS else "bottom-right"
        margin = 0 if min(width, height) < 32 else min(4, max(2, min(width, height) // 32))
        wx0 = margin if "left" in corner else max(0, width - window_width - margin)
        wy0 = margin if "top" in corner else max(0, height - window_height - margin)
        wx1, wy1 = min(width, wx0 + window_width), min(height, wy0 + window_height)
        wx0, wy0 = max(0, wx1 - window_width), max(0, wy1 - window_height)
        color = _color(inset.borderColor)
        thickness = max(1, min(6, int(inset.borderWidth)))
        _border(rgb, display_rect, color, thickness)
        if getattr(inset, "showConnector", False):
            source_center = ((dx0 + dx1 - 1) // 2, (dy0 + dy1 - 1) // 2)
            target_center = ((wx0 + wx1 - 1) // 2, (wy0 + wy1 - 1) // 2)
            _dashed_line(rgb, source_center, target_center, color, thickness)
        enlarged = resize_rgb(crop, wx1 - wx0, wy1 - wy0, inset.interpolation)
        rgb[wy0:wy1, wx0:wx1] = enlarged
        _border(rgb, (wx0, wy0, wx1, wy1), color, thickness)
    return rgb
