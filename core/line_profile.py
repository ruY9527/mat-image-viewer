"""剖面线采样与 CSV 导出（纯 NumPy，不依赖 Qt）。"""

from __future__ import annotations

import csv
import math
from pathlib import Path

import numpy as np


def _bilinear_sample(plane: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    h, w = plane.shape
    x = np.clip(x, 0.0, max(0, w - 1))
    y = np.clip(y, 0.0, max(0, h - 1))
    x0 = np.floor(x).astype(np.int64)
    y0 = np.floor(y).astype(np.int64)
    x1 = np.minimum(x0 + 1, w - 1)
    y1 = np.minimum(y0 + 1, h - 1)
    dx = x - x0
    dy = y - y0
    v00 = plane[y0, x0]
    v10 = plane[y0, x1]
    v01 = plane[y1, x0]
    v11 = plane[y1, x1]
    return (
        v00 * (1.0 - dx) * (1.0 - dy)
        + v10 * dx * (1.0 - dy)
        + v01 * (1.0 - dx) * dy
        + v11 * dx * dy
    )


def sample_line_profile(
    image_hwc: np.ndarray,
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    bands: list[int] | None = None,
    interpolation: str = "bilinear",
) -> dict:
    arr = np.asarray(image_hwc, dtype=np.float64)
    if arr.ndim == 2:
        arr = arr[:, :, None]
    if arr.ndim != 3:
        raise ValueError("剖面线采样输入必须为 2D 或 3D HWC 数组")
    h, w, c = arr.shape
    cx0 = float(np.clip(x0, 0, max(0, w - 1)))
    cy0 = float(np.clip(y0, 0, max(0, h - 1)))
    cx1 = float(np.clip(x1, 0, max(0, w - 1)))
    cy1 = float(np.clip(y1, 0, max(0, h - 1)))
    length = math.hypot(cx1 - cx0, cy1 - cy0)
    count = max(2, int(math.ceil(length)) + 1)
    t = np.linspace(0.0, 1.0, count)
    xs = cx0 + (cx1 - cx0) * t
    ys = cy0 + (cy1 - cy0) * t
    distances = length * t

    selected = bands if bands else [0]
    values: dict[int, np.ndarray] = {}
    for band in selected:
        b = int(np.clip(band, 0, c - 1))
        plane = arr[:, :, b]
        if interpolation == "nearest":
            xi = np.rint(xs).astype(np.int64)
            yi = np.rint(ys).astype(np.int64)
            xi = np.clip(xi, 0, w - 1)
            yi = np.clip(yi, 0, h - 1)
            values[b] = plane[yi, xi]
        else:
            values[b] = _bilinear_sample(plane, xs, ys)
    return {
        "distances": distances,
        "x": xs,
        "y": ys,
        "values": values,
        "length": length,
    }


def export_profile_csv(path: str | Path, profile: dict, labels: dict[int, str] | None = None) -> Path:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    keys = list(profile["values"].keys())
    headers = ["distance_px", "x", "y"] + [
        (labels[k] if labels and k in labels else f"band_{k}") for k in keys
    ]
    with target.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(headers)
        for i in range(len(profile["distances"])):
            row = [
                f"{profile['distances'][i]:.6g}",
                f"{profile['x'][i]:.6g}",
                f"{profile['y'][i]:.6g}",
            ] + [f"{profile['values'][k][i]:.6g}" for k in keys]
            writer.writerow(row)
    return target
