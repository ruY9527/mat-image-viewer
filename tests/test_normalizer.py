"""归一化与统计的 NaN/Inf、RGB 边界测试。"""

import numpy as np
import pytest

from core.mat_parser import MatParser
from core.normalizer import Normalizer


def test_rgb_min_max_normalizes_each_channel_once():
    image = np.stack(
        [
            np.array([[0.0, 10.0], [5.0, 10.0]]),
            np.array([[100.0, 200.0], [150.0, 200.0]]),
            np.array([[1000.0, 2000.0], [1500.0, 2000.0]]),
        ],
        axis=-1,
    )

    result = Normalizer().normalize(image, Normalizer.MODE_MIN_MAX)

    assert result.shape == image.shape
    for channel in range(3):
        assert result[:, :, channel].min() == pytest.approx(0.0)
        assert result[:, :, channel].max() == pytest.approx(1.0)
    np.testing.assert_allclose(result[0, 0], [0.0, 0.0, 0.0])


def test_nonfinite_values_do_not_pollute_statistics_or_normalization():
    image = np.array([[1.0, np.nan], [np.inf, 3.0]])

    stats = MatParser.statistics(image)
    result = Normalizer.min_max_normalize(image)

    assert stats == {"min": 1.0, "max": 3.0, "mean": 2.0, "std": 1.0}
    assert result[0, 0] == pytest.approx(0.0)
    assert result[1, 1] == pytest.approx(1.0)
    assert np.isnan(result[0, 1])
    assert np.isposinf(result[1, 0])


def test_percentile_ignores_nonfinite_values():
    image = np.array([0.0, 1.0, 2.0, 100.0, np.nan, np.inf])

    result = Normalizer.percentile_normalize(image, low=0.0, high=75.0)

    assert np.isfinite(result[:4]).all()
    assert result[0] == pytest.approx(0.0)
    assert result[3] == pytest.approx(1.0)
    assert np.isnan(result[4])


def test_all_nonfinite_and_empty_statistics_are_safe():
    for image in (
        np.array([np.nan, np.inf, -np.inf]),
        np.array([], dtype=np.float32),
    ):
        stats = MatParser.statistics(image)
        assert all(np.isnan(value) for value in stats.values())

    result = Normalizer.min_max_normalize(np.array([np.nan, np.inf]))
    np.testing.assert_array_equal(result, np.zeros(2))
