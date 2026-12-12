"""P2：直方图增强、Gamma、手动拉伸与 ROI 光谱核心测试。"""

import csv
from pathlib import Path

import numpy as np
import pytest

from core.normalizer import Normalizer
from core.rgb_composer import RGBComposer
from core.spectrum_analyzer import (
    detect_wavelength_candidates,
    export_spectra_csv,
    extract_point_spectrum,
    extract_roi_spectrum,
    normalize_rect,
)
from models.mat_file import MatFile
from models.mat_variable import MatVariable


def test_manual_normalize_covers_regular_constant_and_nonfinite():
    image = np.array([[0.0, 5.0], [10.0, np.nan]])
    result = Normalizer.manual_normalize(image, 0.0, 10.0)
    np.testing.assert_allclose(result[:1], [[0.0, 0.5]])
    assert result[1, 0] == 1.0
    assert np.isnan(result[1, 1])

    # 非法区间安全退化为常量，NaN 保留
    invalid = Normalizer.manual_normalize(image, 10.0, 0.0)
    assert invalid[0, 0] == 0.0
    assert np.isnan(invalid[1, 1])

    constant = Normalizer.manual_normalize(np.full((2, 2), 7.0), None, None)
    np.testing.assert_array_equal(constant, np.zeros((2, 2)))


def test_apply_gamma_preserves_nan_and_skips_unit_gamma():
    image = np.array([[0.0, 0.25, 1.0, np.nan, np.inf]])
    same = Normalizer.apply_gamma(image, 1.0)
    assert same is image

    result = Normalizer.apply_gamma(image, 2.0)
    np.testing.assert_allclose(result[0, :3], [0.0, 0.0625, 1.0])
    assert np.isnan(result[0, 3])
    assert np.isposinf(result[0, 4])


def test_compute_histogram_handles_constant_and_nonfinite():
    image = np.array([[1.0, 1.0], [1.0, np.nan]])
    hist = Normalizer.compute_histogram(image, bins=8)
    assert hist["counts"].sum() == 3
    assert hist["counts"][4] == 3
    assert len(hist["bin_edges"]) == 9
    assert hist["lo"] < hist["hi"]

    invalid = Normalizer.compute_histogram(np.array([np.nan, np.inf]), bins=8)
    assert invalid["counts"].sum() == 0
    assert invalid["counts"].size == 8


def test_roi_spectrum_matches_numpy_and_normalizes_rect():
    hwc = np.arange(5 * 6 * 3, dtype=np.float64).reshape(5, 6, 3)
    hwc[0, 0, 1] = np.nan
    hwc[1, 1, 2] = np.inf

    roi = extract_roi_spectrum(hwc, 3, 3, 1, 1)
    region = np.where(np.isfinite(hwc[1:4, 1:4, :]), hwc[1:4, 1:4, :], np.nan)
    expected_mean = np.nanmean(region, axis=(0, 1))
    expected_std = np.nanstd(region, axis=(0, 1), ddof=1)
    np.testing.assert_allclose(roi["mean"], expected_mean, equal_nan=True)
    np.testing.assert_allclose(roi["std"], expected_std, equal_nan=True)
    assert (roi["width"], roi["height"]) == (3, 3)

    assert normalize_rect(9, 9, -1, -1, 6, 5) == (0, 0, 5, 4)
    clamped = extract_roi_spectrum(hwc, -5, -5, 100, 100)
    assert (clamped["width"], clamped["height"]) == (6, 5)


def test_point_spectrum_is_finite_safe():
    hwc = np.arange(2 * 2 * 2, dtype=np.float64).reshape(2, 2, 2)
    np.testing.assert_array_equal(extract_point_spectrum(hwc, 0, 0), [0, 1])
    # 越界坐标 clamp
    np.testing.assert_array_equal(extract_point_spectrum(hwc, 99, 99), [6, 7])


def test_detect_wavelength_candidates_filters_name_and_length():
    mat_file = MatFile(
        Path("scene.mat"),
        [
            MatVariable("wavelength", np.linspace(400, 500, 5)),
            MatVariable("wl", np.array([1, 2, 3, 4, 5])),
            MatVariable("bands", np.arange(3)),
            MatVariable("image", np.zeros((2, 2, 5))),
        ],
    )
    names = [name for name, _ in detect_wavelength_candidates(mat_file, 5)]
    assert names == ["wavelength", "wl"]


def test_export_spectra_csv_has_expected_columns():
    csv_path = Path("spectra.csv")
    export_spectra_csv(
        csv_path,
        [
            {"label": "P1(0,0)", "mean": [1.0, 2.0]},
            {"label": "ROI1", "mean": [3.0, 4.0], "std": [0.5, 0.25]},
        ],
        wavelengths=[400, 410],
    )
    with csv_path.open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.reader(handle))
    assert rows[0] == ["band_index", "wavelength", "P1(0,0)", "ROI1", "ROI1_std"]
    assert rows[1] == ["0", "400.0", "1.0", "3.0", "0.5"]
    assert rows[2] == ["1", "410.0", "2.0", "4.0", "0.25"]
    csv_path.unlink()


def test_rgb_presets_are_filtered_by_channel_count():
    narrow = RGBComposer.rgb_presets(2)
    assert set(narrow) == {"AUTO"}

    basic = RGBComposer.rgb_presets(3)
    assert basic["NATURAL_012"] == (0, 1, 2)
    assert basic["BGR_210"] == (2, 1, 0)
    assert "NIR_FALSE_COLOR_321" not in basic

    hsi = RGBComposer.rgb_presets(31)
    assert hsi["HSI_31_TRUE"] == (25, 14, 6)
    assert hsi["NIR_FALSE_COLOR_321"] == (3, 2, 1)

    aviris = RGBComposer.rgb_presets(224)
    assert aviris["AVIRIS_TRUE"] == (29, 19, 9)
    assert aviris["AVIRIS_FALSE"] == (50, 29, 19)

    assert RGBComposer.auto_bands(3) == (0, 1, 2)
    assert RGBComposer.auto_bands(31) == (20, 12, 5)
