"""P0：双图对比指标（PSNR/SSIM/RMSE/SAM/ERGAS）与残差图测试。"""

import numpy as np
import pytest

from core.compare_metrics import (
    CompareMetrics,
    compute_cube_metrics,
    compute_diff_map,
    compute_slice_metrics,
    compute_ssim,
    infer_data_range,
)


def _cube(height=8, width=8, channels=2):
    return np.array(
        [
            [
                [((x * 7 + y * 13 + c * 5) % 23) / 23 for c in range(channels)]
                for x in range(width)
            ]
            for y in range(height)
        ],
        dtype=np.float64,
    )


def test_identical_images_have_ideal_metrics():
    a = _cube()

    result = compute_cube_metrics(a, a.copy(), data_range=1.0)

    assert isinstance(result, CompareMetrics)
    assert result.shape_match is True
    assert result.rmse == pytest.approx(0.0, abs=1e-12)
    assert result.mae == pytest.approx(0.0, abs=1e-12)
    assert np.isinf(result.psnr)
    assert result.ssim == pytest.approx(1.0, abs=1e-6)
    assert result.sam_deg == pytest.approx(0.0, abs=1e-6)
    assert result.ergas == pytest.approx(0.0, abs=1e-6)
    assert result.valid_pixels == result.total_pixels


def test_known_offset_matches_analytic_rmse_psnr():
    a = _cube()
    b = a + 0.05

    metrics = compute_cube_metrics(a, b, data_range=1.0, ergas_ratio=4.0)
    slice_metrics = compute_slice_metrics(a, b, data_range=1.0)

    assert metrics.rmse == pytest.approx(0.05, abs=1e-9)
    assert metrics.mae == pytest.approx(0.05, abs=1e-9)
    assert metrics.psnr == pytest.approx(
        10 * np.log10(1.0 / 0.0025), abs=1e-9
    )
    assert metrics.ssim == pytest.approx(slice_metrics["ssim"], abs=1e-6)
    assert metrics.sam_deg == pytest.approx(2.5035822060031734, abs=1e-6)
    assert metrics.ergas == pytest.approx(2.646860951496489, abs=1e-6)


def test_nan_and_inf_are_masked_from_all_metrics():
    a = _cube()
    b = a.copy()
    b[0, 0, 0] = np.nan
    b[1, 1, 1] = np.inf
    a[2, 2, 0] = -np.inf

    result = compute_cube_metrics(a, b, data_range=1.0)

    assert result.valid_pixels == a.size - 3
    assert np.isfinite(result.rmse)
    assert np.isfinite(result.ssim)
    assert np.isfinite(result.sam_deg)
    mask = np.isfinite(a) & np.isfinite(b)
    expected = float(np.sqrt(np.mean((a[mask] - b[mask]) ** 2)))
    assert result.rmse == pytest.approx(expected, abs=1e-9)


def test_all_invalid_pixels_return_nan_without_crash():
    a = np.full((4, 4, 2), np.nan)
    b = np.full((4, 4, 2), np.inf)

    result = compute_cube_metrics(a, b)

    assert result.valid_pixels == 0
    assert np.isnan(result.rmse)
    assert np.isnan(result.ssim)
    assert result.sam_deg is None or np.isnan(result.sam_deg)


def test_shape_mismatch_is_reported_without_computation():
    a = _cube()
    result = compute_cube_metrics(a, a[:4, :4], data_range=1.0)

    assert result.shape_match is False
    assert np.isnan(result.rmse)
    assert result.valid_pixels == 0
    with pytest.raises(ValueError):
        compute_diff_map(a, a[:4, :4])


def test_small_image_ssim_window_shrinks_without_out_of_bounds():
    a = np.arange(25, dtype=np.float64).reshape(5, 5)
    b = a + 1.0

    assert np.isfinite(compute_ssim(a, b, data_range=24.0))
    tiny = np.array([[1.0, 2.0], [3.0, 4.0]])
    assert compute_ssim(tiny, tiny, data_range=3.0) == pytest.approx(1.0, abs=1e-6)


def test_constant_image_psnr_and_ssim_are_safe():
    a = np.full((8, 8), 10.0)
    b = np.full((8, 8), 10.0)

    result = compute_slice_metrics(a, b)

    assert result["rmse"] == 0.0
    assert np.isinf(result["psnr"])
    assert result["ssim"] == pytest.approx(1.0, abs=1e-6)


def test_infer_data_range_covers_unit_integer_and_arbitrary_scale():
    assert infer_data_range(np.array([0.0, 0.5, 1.0])) == 1.0
    assert infer_data_range(np.array([0, 120, 255], dtype=np.uint8)) == 255.0
    assert infer_data_range(np.array([100.0, 300.0])) == 200.0
    assert infer_data_range(np.array([np.nan, np.inf])) == 1.0


def test_diff_map_gain_and_nonfinite_handling():
    a = np.array([[1.0, np.nan], [3.0, np.inf]])
    b = np.array([[0.5, 2.0], [1.0, 1.0]])

    diff = compute_diff_map(a, b, gain=4.0)

    np.testing.assert_allclose(diff[0, 0], 2.0)
    assert diff[0, 1] == 0.0
    assert diff[1, 0] == 8.0
    assert diff[1, 1] == 0.0
