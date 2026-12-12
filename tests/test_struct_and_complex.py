"""P1-4：MATLAB struct/cell 递归展开、复数投影与 display_range 测试。"""

import numpy as np
import pytest
from scipy.io import savemat

from core.image_processor import ImageProcessor
from core.mat_reader import MatReader
from models.viewer_settings import ViewerSettings


def _write_nested_mat(path):
    """生成包含嵌套 struct 与 cell 的 v5 MAT 文件。"""
    savemat(
        str(path),
        {
            "scene": {
                "hsi": np.arange(12, dtype=np.float64).reshape(3, 4),
                "meta": {"pan": np.ones((2, 2), dtype=np.float64)},
            },
            "cells": np.array(
                [
                    np.arange(6, dtype=np.float64).reshape(2, 3),
                    np.array([], dtype=np.float64),  # 空 cell，应跳过
                    np.full((2, 2), 7.0),
                ],
                dtype=object,
            ),
            "plain": np.arange(6, dtype=np.float64).reshape(2, 3),
        },
    )


def test_struct_and_cell_are_expanded_with_full_paths(tmp_path):
    path = tmp_path / "nested.mat"
    _write_nested_mat(path)

    mat_file = MatReader().read(path)

    names = mat_file.variable_names()
    assert "scene/hsi" in names
    assert "scene/meta/pan" in names
    assert "cells[0]" in names
    assert "cells[2]" in names
    assert "plain" in names
    assert "cells[1]" not in names  # 空项跳过
    assert mat_file.get_variable("scene/hsi").shape == (3, 4)
    np.testing.assert_array_equal(
        mat_file.get_variable("cells[2]").data, np.full((2, 2), 7.0)
    )


def test_recursion_depth_limit_prevents_unbounded_expansion(monkeypatch):
    import config

    variables = []
    monkeypatch.setattr(config, "MAX_STRUCT_DEPTH", 2)
    # 超过深度上限时直接停止展开，避免循环引用无限递归。
    MatReader._extract_scipy_variables(
        "deep",
        np.arange(4, dtype=np.float64),
        variables,
        depth=config.MAX_STRUCT_DEPTH + 1,
    )
    assert variables == []


@pytest.mark.parametrize(
    "mode, expected",
    [
        ("MAGNITUDE", [np.sqrt(5.0), 5.0]),
        ("LOG_MAGNITUDE", [np.log1p(np.sqrt(5.0)), np.log1p(5.0)]),
        ("PHASE", [np.arctan2(2.0, 1.0), np.arctan2(-4.0, 3.0)]),
        ("REAL", [1.0, 3.0]),
        ("IMAG", [2.0, -4.0]),
    ],
)
def test_complex_projection_modes(mode, expected):
    data = np.array(
        [[1 + 2j, 3 - 4j], [5 + 0j, 0 + 0j]], dtype=np.complex128
    )
    settings = ViewerSettings(
        dimension_mode="HWC",
        normalize=False,
        normalize_mode="NONE",
        complex_mode=mode,
    )

    result = ImageProcessor().render(data, settings)

    np.testing.assert_allclose(result.image[0, :], expected, rtol=1e-12)
    assert result.complex_mode == mode
    assert np.iscomplexobj(result.raw_hwc)
    assert result.display_range is None


def test_complex_mode_changes_invalidate_render_cache():
    data = np.array(
        [[1 + 2j, 3 - 4j], [5 + 0j, 0 + 0j]], dtype=np.complex128
    )
    settings = ViewerSettings(
        dimension_mode="HWC", normalize=False, normalize_mode="NONE"
    )
    processor = ImageProcessor()

    settings.complex_mode = "MAGNITUDE"
    magnitude = processor.render(data, settings)
    assert processor.render(data, settings) is magnitude

    settings.complex_mode = "PHASE"
    phase = processor.render(data, settings)
    assert phase is not magnitude
    assert not np.allclose(phase.image, magnitude.image)


def test_complex_projection_is_nan_and_inf_safe():
    data = np.array(
        [[np.nan + 1j, np.inf + 2j], [1 + 1j, 2 + 2j]], dtype=np.complex128
    )
    settings = ViewerSettings(
        dimension_mode="HWC",
        normalize=False,
        normalize_mode="NONE",
        complex_mode="LOG_MAGNITUDE",
    )

    image = ImageProcessor().render(data, settings).image

    assert np.isnan(image[0, 0])
    assert np.isposinf(image[0, 1])


def test_display_range_tracks_normalization_mode():
    data = np.array(
        [[0.0, 10.0, 20.0], [30.0, 100.0, np.nan], [np.inf, 5.0, 15.0]]
    )
    finite = data[np.isfinite(data)]
    processor = ImageProcessor()

    settings = ViewerSettings(
        dimension_mode="HWC", normalize=True, normalize_mode="MIN_MAX"
    )
    assert processor.render(data, settings).display_range == (0.0, 100.0)

    settings.normalize_mode = "PERCENTILE"
    settings.percentile_low = 20.0
    settings.percentile_high = 80.0
    expected = (
        float(np.percentile(finite, 20.0)),
        float(np.percentile(finite, 80.0)),
    )
    assert processor.render(data, settings).display_range == expected

    settings.normalize_mode = "NONE"
    assert processor.render(data, settings).display_range is None

    settings.normalize = False
    settings.normalize_mode = "MIN_MAX"
    assert processor.render(data, settings).display_range is None


def test_display_range_is_none_for_rgb_composite():
    data = np.arange(2 * 3 * 3, dtype=np.float64).reshape(2, 3, 3)
    settings = ViewerSettings(
        dimension_mode="HWC",
        display_mode="RGB",
        normalize=True,
        normalize_mode="MIN_MAX",
    )

    assert ImageProcessor().render(data, settings).display_range is None
