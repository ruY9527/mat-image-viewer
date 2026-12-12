"""双图对比科研指标（纯 NumPy，无 PySide6 依赖）。

与 web/src/core/compareMetrics.ts 逐项对齐：
    RMSE / MAE / PSNR / SSIM / SAM / ERGAS / diff map

所有统计量仅对 A、B 同时有限的像元生效；NaN / ±Inf / 常量图均安全。
"""

from dataclasses import dataclass

import numpy as np

# SSIM 参数（Wang et al. 2004）
SSIM_WIN_SIZE = 11
SSIM_SIGMA = 1.5
SSIM_K1 = 0.01
SSIM_K2 = 0.03
SAM_EPS = 1e-12


@dataclass
class CompareMetrics:
    rmse: float
    mae: float
    psnr: float
    ssim: float
    sam_deg: float | None
    ergas: float | None
    data_range: float
    valid_pixels: int
    total_pixels: int
    shape_match: bool


def infer_data_range(ref: np.ndarray) -> float:
    """从参考图推断 PSNR 的 data_range。

    [0,1] 浮点 → 1.0；整数量化 ≤255 → 255.0；其余 → max - min。
    无有限值时回退到 1.0，避免除零。
    """
    arr = np.asarray(ref)
    finite = arr[np.isfinite(arr)]
    if finite.size == 0:
        return 1.0
    lo = float(np.min(finite))
    hi = float(np.max(finite))
    if lo >= 0.0 and hi <= 1.0:
        return 1.0
    if np.issubdtype(arr.dtype, np.integer) and hi <= 255:
        return 255.0
    span = hi - lo
    return span if np.isfinite(span) and span > 0 else 1.0


def _valid_pixels(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    a = np.asarray(a, dtype=np.float64)
    b = np.asarray(b, dtype=np.float64)
    mask = np.isfinite(a) & np.isfinite(b)
    return a, b, mask


def _gaussian_kernel(win: int, sigma: float) -> np.ndarray:
    offsets = np.arange(-(win // 2), win // 2 + 1, dtype=np.float64)
    kernel = np.exp(-(offsets ** 2) / (2.0 * sigma ** 2))
    return kernel / kernel.sum()


def _gaussian_filter(image: np.ndarray, kernel: np.ndarray) -> np.ndarray:
    """可分离 1D 高斯卷积，reflect（不重复边缘）填充，与 TS 版一致。"""
    pad = kernel.size // 2
    if pad == 0:
        return image.copy()
    rows, cols = image.shape
    padded = np.pad(image, ((0, 0), (pad, pad)), mode="reflect")
    horizontal = np.zeros_like(image)
    for index, weight in enumerate(kernel):
        horizontal += weight * padded[:, index:index + cols]

    padded = np.pad(horizontal, ((pad, pad), (0, 0)), mode="reflect")
    output = np.zeros_like(image)
    for index, weight in enumerate(kernel):
        output += weight * padded[index:index + rows, :]
    return output


def compute_ssim(
    a: np.ndarray,
    b: np.ndarray,
    data_range: float | None = None,
    win_size: int = SSIM_WIN_SIZE,
    sigma: float = SSIM_SIGMA,
) -> float:
    """标准滑窗高斯 SSIM；小图自动收缩窗口，边长 < 3 退化为全局统计。"""
    a = np.asarray(a, dtype=np.float64)
    b = np.asarray(b, dtype=np.float64)
    if a.shape != b.shape or a.size == 0 or a.ndim != 2:
        return float("nan")
    mask = np.isfinite(a) & np.isfinite(b)
    valid_count = int(np.count_nonzero(mask))
    if valid_count == 0:
        return float("nan")

    dynamic = data_range if data_range is not None and np.isfinite(data_range) else infer_data_range(a)
    dynamic = abs(float(dynamic))
    c1 = (SSIM_K1 * dynamic) ** 2
    c2 = (SSIM_K2 * dynamic) ** 2

    clean_a = np.where(mask, a, 0.0)
    clean_b = np.where(mask, b, 0.0)

    smallest = min(a.shape)
    if smallest < 3:
        # 过小图像无法形成局部窗口，使用全局 SSIM 作为安全退化。
        mu_a = float(np.mean(clean_a[mask]))
        mu_b = float(np.mean(clean_b[mask]))
        va = float(np.var(clean_a[mask]))
        vb = float(np.var(clean_b[mask]))
        cov = float(np.mean((clean_a[mask] - mu_a) * (clean_b[mask] - mu_b)))
    else:
        win = min(win_size, smallest)
        if win % 2 == 0:
            win -= 1
        kernel = _gaussian_kernel(win, sigma)
        mu_a = _gaussian_filter(clean_a, kernel)
        mu_b = _gaussian_filter(clean_b, kernel)
        sigma_a2 = _gaussian_filter(clean_a * clean_a, kernel) - mu_a * mu_a
        sigma_b2 = _gaussian_filter(clean_b * clean_b, kernel) - mu_b * mu_b
        sigma_ab = _gaussian_filter(clean_a * clean_b, kernel) - mu_a * mu_b
        numerator = (2.0 * mu_a * mu_b + c1) * (2.0 * sigma_ab + c2)
        denominator = (mu_a * mu_a + mu_b * mu_b + c1) * (sigma_a2 + sigma_b2 + c2)
        score = np.divide(
            numerator, denominator,
            out=np.zeros_like(numerator), where=denominator > 0,
        )
        # 完全相同且方差为 0 时按定义 SSIM = 1。
        score = np.where(
            (denominator <= 0) & (np.abs(clean_a - clean_b) < 1e-15), 1.0, score
        )
        return float(np.mean(score[mask]))

    numerator = (2.0 * mu_a * mu_b + c1) * (2.0 * cov + c2)
    denominator = (mu_a * mu_a + mu_b * mu_b + c1) * (va + vb + c2)
    if denominator <= 0:
        return 1.0 if np.allclose(clean_a[mask], clean_b[mask]) else 0.0
    return float(numerator / denominator)


def compute_slice_metrics(
    a: np.ndarray,
    b: np.ndarray,
    data_range: float | None = None,
) -> dict:
    """当前视图（任意形状）的 RMSE / MAE / PSNR / SSIM 与有效像元统计。"""
    a, b, mask = _valid_pixels(a, b)
    total = int(a.size)
    valid = int(np.count_nonzero(mask))
    result = {
        "rmse": float("nan"),
        "mae": float("nan"),
        "psnr": float("inf") if valid == 0 else float("nan"),
        "ssim": float("nan"),
        "data_range": float(data_range) if data_range is not None else infer_data_range(a),
        "valid_pixels": valid,
        "total_pixels": total,
    }
    if valid == 0:
        return result

    diff = a[mask] - b[mask]
    mse = float(np.mean(diff * diff))
    result["rmse"] = float(np.sqrt(mse))
    result["mae"] = float(np.mean(np.abs(diff)))
    dynamic = result["data_range"]
    if dynamic <= 0:
        result["psnr"] = float("nan")
    elif mse <= 0:
        result["psnr"] = float("inf")
    else:
        result["psnr"] = float(10.0 * np.log10((dynamic * dynamic) / mse))

    if a.ndim == 2:
        result["ssim"] = compute_ssim(a, b, dynamic)
    elif a.ndim == 3:
        channels = [
            compute_ssim(a[:, :, index], b[:, :, index], dynamic)
            for index in range(a.shape[2])
        ]
        finite_scores = [value for value in channels if np.isfinite(value)]
        result["ssim"] = (
            float(np.mean(finite_scores)) if finite_scores else float("nan")
        )
    return result


def _sam_degrees(a_hwc: np.ndarray, b_hwc: np.ndarray) -> float:
    a = np.asarray(a_hwc, dtype=np.float64)
    b = np.asarray(b_hwc, dtype=np.float64)
    finite = np.isfinite(a).all(axis=2) & np.isfinite(b).all(axis=2)
    if not np.any(finite):
        return float("nan")
    av = a[finite]
    bv = b[finite]
    norm_a = np.linalg.norm(av, axis=1)
    norm_b = np.linalg.norm(bv, axis=1)
    usable = (norm_a > SAM_EPS) & (norm_b > SAM_EPS)
    if not np.any(usable):
        return float("nan")
    # 先用 EPS 过滤零向量，再直接归一，避免 EPS 使自对比 SAM 偏离 0。
    cosine = np.sum(av[usable] * bv[usable], axis=1) / (
        norm_a[usable] * norm_b[usable]
    )
    cosine = np.clip(cosine, -1.0, 1.0)
    return float(np.mean(np.degrees(np.arccos(cosine))))


def _ergas(a_hwc: np.ndarray, b_hwc: np.ndarray, ratio: float) -> float:
    if not np.isfinite(ratio) or ratio <= 0:
        return float("nan")
    channels = a_hwc.shape[2]
    terms = []
    for index in range(channels):
        a = a_hwc[:, :, index]
        b = b_hwc[:, :, index]
        mask = np.isfinite(a) & np.isfinite(b)
        if not np.any(mask):
            continue
        mean_ref = float(np.mean(a[mask]))
        if not np.isfinite(mean_ref) or abs(mean_ref) < SAM_EPS:
            continue
        rmse = float(np.sqrt(np.mean((a[mask] - b[mask]) ** 2)))
        terms.append((rmse / mean_ref) ** 2)
    if not terms:
        return float("nan")
    return float(100.0 / ratio * np.sqrt(np.mean(terms)))


def compute_cube_metrics(
    a_hwc: np.ndarray,
    b_hwc: np.ndarray,
    data_range: float | None = None,
    ergas_ratio: float = 4.0,
) -> CompareMetrics:
    """全立方体指标；尺寸不一致时返回 shape_match=False 且不计算。"""
    a = np.asarray(a_hwc)
    b = np.asarray(b_hwc)
    dynamic = float(data_range) if data_range is not None else infer_data_range(a)
    total = int(a.size)
    if a.shape != b.shape:
        return CompareMetrics(
            rmse=float("nan"), mae=float("nan"), psnr=float("nan"),
            ssim=float("nan"), sam_deg=None, ergas=None,
            data_range=dynamic, valid_pixels=0, total_pixels=total,
            shape_match=False,
        )

    slice_metrics = compute_slice_metrics(a, b, dynamic)
    channels = a.shape[2] if a.ndim == 3 else 1
    multi = a.ndim == 3 and channels >= 2
    return CompareMetrics(
        rmse=slice_metrics["rmse"],
        mae=slice_metrics["mae"],
        psnr=slice_metrics["psnr"],
        ssim=slice_metrics["ssim"],
        sam_deg=_sam_degrees(a, b) if multi else None,
        ergas=_ergas(a, b, ergas_ratio) if multi else None,
        data_range=slice_metrics["data_range"],
        valid_pixels=slice_metrics["valid_pixels"],
        total_pixels=total,
        shape_match=True,
    )


def compute_diff_map(a: np.ndarray, b: np.ndarray, gain: float = 1.0) -> np.ndarray:
    """绝对残差 × 倍率；非有限像元与非法倍率安全输出 0。"""
    a = np.asarray(a, dtype=np.float64)
    b = np.asarray(b, dtype=np.float64)
    scale = float(gain) if np.isfinite(gain) else 1.0
    if a.shape != b.shape:
        raise ValueError(f"尺寸不一致，无法计算残差: {a.shape} vs {b.shape}")
    mask = np.isfinite(a) & np.isfinite(b)
    with np.errstate(over="ignore", invalid="ignore"):
        diff = np.abs(a - b) * scale
    diff = np.where(np.isfinite(diff), diff, 0.0)
    return np.where(mask, diff, 0.0)
