"""离散分类图 / 语义分割掩膜渲染与精度指标（纯 NumPy，不依赖 Qt）。"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

# matplotlib tab20（20 色）+ 扩展高对比度类别表，确保与网页版逐项一致。
LABEL_PALETTE_RGB: tuple[tuple[int, int, int], ...] = (
    (31, 119, 180), (174, 199, 232), (255, 127, 14), (255, 187, 120),
    (44, 160, 44), (152, 223, 138), (214, 39, 40), (255, 152, 150),
    (148, 103, 189), (197, 176, 213), (140, 86, 75), (196, 156, 148),
    (227, 119, 194), (247, 182, 210), (127, 127, 127), (199, 199, 199),
    (188, 189, 34), (219, 219, 141), (23, 190, 207), (158, 218, 229),
    (57, 59, 121), (82, 84, 163), (107, 110, 207), (156, 158, 222),
    (99, 121, 57), (140, 162, 82), (181, 207, 107), (206, 219, 156),
    (140, 109, 49), (189, 158, 57), (231, 186, 82), (231, 203, 148),
    (132, 60, 57), (173, 73, 74), (214, 97, 107), (231, 150, 156),
    (123, 65, 115), (165, 81, 148), (206, 109, 189), (222, 158, 214),
)

_PALETTE = np.asarray(LABEL_PALETTE_RGB, dtype=np.uint8)


@dataclass
class ClassificationMetrics:
    oa: float
    aa: float
    kappa: float
    per_class_accuracy: dict[int, float]
    valid_pixels: int
    error_count: int
    error_mask: np.ndarray


def class_color(class_id: int, zero_as_background: bool = True) -> tuple[int, int, int]:
    if zero_as_background and class_id == 0:
        return (0, 0, 0)
    idx = (abs(int(class_id)) - (1 if zero_as_background and class_id > 0 else 0)) % len(LABEL_PALETTE_RGB)
    return LABEL_PALETTE_RGB[idx]


def is_likely_label_map(array_2d: np.ndarray, max_classes: int = 64) -> bool:
    arr = np.asarray(array_2d)
    if arr.ndim != 2 or arr.size == 0:
        return False
    if np.iscomplexobj(arr):
        return False
    if np.issubdtype(arr.dtype, np.integer) or np.issubdtype(arr.dtype, np.bool_):
        unique = np.unique(arr)
    else:
        finite = arr[np.isfinite(arr)]
        if finite.size == 0 or not np.all(finite == np.floor(finite)):
            return False
        unique = np.unique(finite.astype(np.int64))
    if unique.size == 0 or unique.size > max_classes:
        return False
    return int(unique.min()) in (0, 1)


def render_label_map(array_2d: np.ndarray, zero_as_background: bool = True) -> np.ndarray:
    arr = np.asarray(array_2d)
    if arr.ndim != 2:
        raise ValueError("分类标签图输入必须为 2D 数组")
    finite = np.isfinite(arr)
    labels = np.zeros(arr.shape, dtype=np.int64)
    labels[finite] = np.rint(arr[finite]).astype(np.int64)
    offset = 1 if zero_as_background else 0
    indices = np.mod(np.abs(labels) - offset, len(_PALETTE))
    rgb = _PALETTE[indices]
    if zero_as_background:
        rgb[labels == 0] = 0
    rgb[~finite] = 0
    return rgb


def compute_class_distribution(array_2d: np.ndarray, ignore_zero: bool = True) -> list[dict]:
    arr = np.asarray(array_2d)
    if arr.ndim != 2:
        raise ValueError("分类标签图输入必须为 2D 数组")
    finite = arr[np.isfinite(arr)]
    labels = np.rint(finite).astype(np.int64)
    if ignore_zero:
        labels = labels[labels != 0]
    total = int(labels.size)
    if total == 0:
        return []
    unique, counts = np.unique(labels, return_counts=True)
    result = []
    for cls, count in zip(unique.tolist(), counts.tolist()):
        result.append({
            "class_id": int(cls),
            "count": int(count),
            "ratio": float(count) / total,
            "color": class_color(int(cls), zero_as_background=ignore_zero),
        })
    return result


def compute_classification_metrics(
    gt: np.ndarray,
    pred: np.ndarray,
    ignore_zero: bool = True,
) -> ClassificationMetrics:
    gt_arr = np.asarray(gt)
    pred_arr = np.asarray(pred)
    if gt_arr.ndim != 2 or pred_arr.ndim != 2 or gt_arr.shape != pred_arr.shape:
        raise ValueError("分类精度评估要求 GT 与 Pred 为同尺寸 2D 数组")
    valid = np.isfinite(gt_arr) & np.isfinite(pred_arr)
    gt_lbl = np.zeros(gt_arr.shape, dtype=np.int64)
    pred_lbl = np.zeros(pred_arr.shape, dtype=np.int64)
    gt_lbl[valid] = np.rint(gt_arr[valid]).astype(np.int64)
    pred_lbl[valid] = np.rint(pred_arr[valid]).astype(np.int64)
    if ignore_zero:
        valid &= gt_lbl != 0
    valid_count = int(valid.sum())
    error_mask = valid & (gt_lbl != pred_lbl)
    error_count = int(error_mask.sum())
    if valid_count == 0:
        return ClassificationMetrics(
            oa=float("nan"),
            aa=float("nan"),
            kappa=float("nan"),
            per_class_accuracy={},
            valid_pixels=0,
            error_count=0,
            error_mask=error_mask,
        )

    gt_v = gt_lbl[valid]
    pred_v = pred_lbl[valid]
    classes = np.unique(np.concatenate([gt_v, pred_v]))
    gt_classes = np.unique(gt_v)

    correct = int(np.sum(gt_v == pred_v))
    oa = correct / valid_count

    per_class: dict[int, float] = {}
    pe_sum = 0.0
    for cls in classes.tolist():
        gt_c = int(np.sum(gt_v == cls))
        pred_c = int(np.sum(pred_v == cls))
        pe_sum += (gt_c * pred_c) / (valid_count * valid_count)
    for cls in gt_classes.tolist():
        mask = gt_v == cls
        per_class[int(cls)] = float(np.sum(pred_v[mask] == cls)) / int(mask.sum())
    aa = float(np.mean(list(per_class.values()))) if per_class else float("nan")
    if abs(1.0 - pe_sum) < 1e-12:
        kappa = 1.0 if correct == valid_count else float("nan")
    else:
        kappa = float((oa - pe_sum) / (1.0 - pe_sum))
    return ClassificationMetrics(
        oa=float(oa),
        aa=aa,
        kappa=kappa,
        per_class_accuracy=per_class,
        valid_pixels=valid_count,
        error_count=error_count,
        error_mask=error_mask,
    )
