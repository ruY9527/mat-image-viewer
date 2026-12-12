"""光谱分析核心（无 PySide6 依赖）。

点/ROI 光谱、波长轴自动识别与论文级 CSV 导出；对 NaN/±Inf 免疫。
"""

import csv
import re
from pathlib import Path

import numpy as np

from models.mat_file import MatFile

_WAVELENGTH_HINTS = ("wavelength", "wavelengths", "wl", "bands", "lambda")


def normalize_rect(
    x0: int, y0: int, x1: int, y1: int, width: int, height: int
) -> tuple[int, int, int, int]:
    """规范化反向/越界矩形并 clamp 到 [0,W-1]×[0,H-1]。"""
    left, right = sorted((int(x0), int(x1)))
    top, bottom = sorted((int(y0), int(y1)))
    left = max(0, min(width - 1, left))
    right = max(0, min(width - 1, right))
    top = max(0, min(height - 1, top))
    bottom = max(0, min(height - 1, bottom))
    return left, top, right, bottom


def extract_point_spectrum(hwc: np.ndarray, x: int, y: int) -> np.ndarray:
    arr = np.asarray(hwc)
    sx = max(0, min(arr.shape[1] - 1, int(x)))
    sy = max(0, min(arr.shape[0] - 1, int(y)))
    return arr[sy, sx, :].astype(np.float64)


def extract_roi_spectrum(
    hwc: np.ndarray, x0: int, y0: int, x1: int, y1: int
) -> dict:
    """矩形区域逐波段均值/标准差（仅有限像元）。"""
    arr = np.asarray(hwc)
    height, width, channels = arr.shape[:3]
    left, top, right, bottom = normalize_rect(x0, y0, x1, y1, width, height)
    region = arr[top:bottom + 1, left:right + 1, :].astype(np.float64)
    finite = np.isfinite(region)
    counts = finite.sum(axis=(0, 1))
    with np.errstate(invalid="ignore", divide="ignore"):
        total = np.where(counts > 0, np.sum(np.where(finite, region, 0.0), axis=(0, 1)), np.nan)
        mean = total / np.where(counts > 0, counts, 1)
        squared = np.sum(np.where(finite, (region - np.where(counts > 0, mean, 0.0)) ** 2, 0.0), axis=(0, 1))
        std = np.sqrt(np.where(counts > 1, squared / np.maximum(counts - 1, 1), np.nan))
    std = np.where(counts > 1, std, np.nan)
    mean = np.where(counts > 0, mean, np.nan)
    return {
        "mean": mean,
        "std": std,
        "valid_counts": counts.astype(np.int64),
        "width": right - left + 1,
        "height": bottom - top + 1,
    }


def detect_wavelength_candidates(
    mat_file: MatFile, channels: int
) -> list[tuple[str, np.ndarray]]:
    """扫描 1D 数值变量，匹配名称与通道数一致的波长向量。"""
    candidates: list[tuple[str, np.ndarray]] = []
    for variable in mat_file.variables:
        if variable.ndim != 1:
            continue
        name = variable.name.split("/")[-1].lower()
        name = re.sub(r"\[\d+\]$", "", name)
        if not any(hint in name for hint in _WAVELENGTH_HINTS):
            continue
        try:
            data = np.asarray(variable.data, dtype=np.float64).ravel()
        except Exception:
            continue
        if data.size != channels or not np.isfinite(data).all():
            continue
        if not (np.all(data > 0) or np.all(np.diff(data) >= 0) or np.all(np.diff(data) <= 0)):
            continue
        candidates.append((variable.name, data))
    return candidates


def export_spectra_csv(
    path: str | Path,
    series_list: list[dict],
    wavelengths=None,
) -> Path:
    """导出 CSV：首列 band_index，可选 wavelength，后续每列一条曲线。"""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    if wavelengths is None:
        wavelengths = []
    wavelengths = np.asarray(wavelengths, dtype=np.float64).ravel()

    headers = ["band_index"]
    if wavelengths.size:
        headers.append("wavelength")
    for series in series_list:
        label = str(series.get("label", "series"))
        headers.append(label)
        if series.get("std") is not None:
            headers.append(f"{label}_std")

    lengths = [len(np.asarray(series.get("mean", []), dtype=np.float64)) for series in series_list]
    rows = max(lengths) if lengths else (wavelengths.size if wavelengths.size else 0)

    with target.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.writer(handle)
        writer.writerow(headers)
        for index in range(rows):
            row = [index]
            if wavelengths.size:
                row.append(
                    float(wavelengths[index]) if index < wavelengths.size else ""
                )
            for series in series_list:
                mean = np.asarray(series.get("mean", []), dtype=np.float64).ravel()
                std = series.get("std")
                std_array = (
                    np.asarray(std, dtype=np.float64).ravel() if std is not None else None
                )
                row.append(float(mean[index]) if index < mean.size else "")
                if std_array is not None:
                    row.append(
                        float(std_array[index]) if index < std_array.size else ""
                    )
            writer.writerow(row)
    return target
