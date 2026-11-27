"""P1-1/P1-2：渲染缓存、分块统计与 colormap LUT 测试。"""

import numpy as np
from matplotlib import colormaps

import config
from core.image_processor import ImageProcessor
from core.mat_parser import MatParser
from models.viewer_settings import ViewerSettings
from utils import image_utils


def _settings(**overrides):
    values = {
        "dimension_mode": "HWC",
        "display_mode": "SINGLE_BAND",
        "band_index": 1,
        "normalize": True,
        "normalize_mode": "MIN_MAX",
        "auto_resize": True,
        "output_width": 8,
        "output_height": 6,
    }
    values.update(overrides)
    return ViewerSettings(**values)


def test_colormap_only_and_render_changes_reuse_correct_cache_levels():
    data = np.arange(4 * 5 * 3, dtype=np.float32).reshape(4, 5, 3)
    data[0, 0, 1] = np.nan
    processor = ImageProcessor()
    settings = _settings()

    first = processor.render(data, settings)
    assert processor.render(data, settings) is first
    settings.colormap = "viridis"
    assert processor.render(data, settings) is first

    settings.band_index = 2
    changed = processor.render(data, settings)
    assert changed is not first
    assert changed.hwc is first.hwc
    assert changed.stats is first.stats
    expected = ImageProcessor().render(data, settings)
    np.testing.assert_allclose(changed.image, expected.image, equal_nan=True)
    assert changed.stats == expected.stats


def test_dimension_mode_and_data_identity_invalidate_cache():
    data = np.arange(3 * 4 * 5, dtype=np.float32).reshape(3, 4, 5)
    settings = _settings(auto_resize=False, normalize=False, normalize_mode="NONE")
    processor = ImageProcessor()
    settings.dimension_mode = "CHW"

    chw = processor.render(data, settings)
    assert chw.layout == "CHW"
    settings.dimension_mode = "HWC"
    hwc = processor.render(data, settings)
    assert hwc.layout == "HWC"
    assert hwc.hwc is data

    replacement = data.copy()
    settings.dimension_mode = "CHW"
    replaced = processor.render(replacement, settings)
    assert replaced is not chw
    assert replaced.hwc is not chw.hwc
    assert replaced.stats is not chw.stats
    np.testing.assert_allclose(replaced.image, chw.image)


def test_statistics_are_chunked_and_match_finite_numpy_values(monkeypatch):
    monkeypatch.setattr(config, "STATS_CHUNK_SIZE", 7)
    data = np.arange(101, dtype=np.float64)
    data[3] = np.nan
    data[4] = np.inf
    data[5] = -np.inf
    finite = data[np.isfinite(data)]

    stats = MatParser.statistics(data)
    assert stats["min"] == float(finite.min())
    assert stats["max"] == float(finite.max())
    # 分块在线算法与 NumPy 两路求和允许存在末位舍入差异。
    np.testing.assert_allclose(
        stats["mean"], float(finite.mean()), rtol=1e-14, atol=1e-14
    )
    np.testing.assert_allclose(
        stats["std"], float(finite.std()), rtol=1e-14, atol=1e-14
    )


def test_chunked_statistics_use_float64_accumulation(monkeypatch):
    monkeypatch.setattr(config, "STATS_CHUNK_SIZE", 2)
    data = np.array([1e20, 1e20, 1e20, 1e20], dtype=np.float32)
    stats = MatParser.statistics(data)
    assert np.isfinite(stats["std"])
    assert stats["std"] == 0.0


def test_chunked_statistics_avoid_extreme_finite_overflow(monkeypatch):
    """极大有限值跨块统计不发生求和或平方和溢出。"""
    monkeypatch.setattr(config, "STATS_CHUNK_SIZE", 2)
    same_sign = MatParser.statistics(np.full(5, 1e308, dtype=np.float64))
    assert same_sign == {
        "min": 1e308,
        "max": 1e308,
        "mean": 1e308,
        "std": 0.0,
    }

    mixed = MatParser.statistics(
        np.array([1e308, -1e308, 1e308, -1e308], dtype=np.float64)
    )
    assert mixed["mean"] == 0.0
    assert mixed["std"] == 1e308


def test_colormap_lut_is_cached_and_pixel_exact():
    gray = np.array([[0.0, 0.25], [0.5, 1.0]])
    image_utils._colormap_lut.cache_clear()
    first = image_utils.apply_colormap(gray, "viridis")
    after_first = image_utils._colormap_lut.cache_info()
    second = image_utils.apply_colormap(gray, "viridis")
    after_second = image_utils._colormap_lut.cache_info()

    assert after_first.misses == 1
    assert after_second.hits == after_first.hits + 1
    assert after_second.misses == 1
    assert image_utils._colormap_lut("viridis").shape == (256, 3)
    assert image_utils._colormap_lut("viridis").dtype == np.uint8
    np.testing.assert_array_equal(first, second)

    levels = image_utils.to_uint8(gray)
    rgba = colormaps.get_cmap("viridis")(np.linspace(0.0, 1.0, 256))
    expected = (rgba[:, :3] * 255.0).astype(np.uint8)[levels]
    np.testing.assert_array_equal(first, expected)
