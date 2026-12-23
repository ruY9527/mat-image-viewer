"""v1.3.0 P2 单元测试：分类图、OA/AA/Kappa、剖面线、发散色图。"""

import math

import numpy as np

from core.label_map import (
    compute_class_distribution,
    compute_classification_metrics,
    is_likely_label_map,
    render_label_map,
)
from core.line_profile import export_profile_csv, sample_line_profile
from utils.image_utils import apply_colormap


def test_is_likely_label_map():
    assert is_likely_label_map(np.array([[0, 1, 2], [2, 1, 0]], dtype=np.uint8))
    assert not is_likely_label_map(np.linspace(0.0, 1.0, 100).reshape(10, 10))
    assert not is_likely_label_map(np.zeros((4, 4, 3), dtype=np.uint8))


def test_render_label_map_zero_background_and_stability():
    gt = np.array([[0, 1], [2, 3]], dtype=np.int32)
    rgb = render_label_map(gt, zero_as_background=True)
    assert rgb.shape == (2, 2, 3)
    assert tuple(rgb[0, 0]) == (0, 0, 0)
    assert tuple(rgb[0, 1]) != tuple(rgb[1, 0])
    assert np.array_equal(rgb, render_label_map(gt, zero_as_background=True))


def test_classification_metrics_perfect_known_and_empty():
    gt = np.array([[0, 1, 1], [2, 2, 0]], dtype=np.int32)
    perfect = compute_classification_metrics(gt, gt, ignore_zero=True)
    assert math.isclose(perfect.oa, 1.0)
    assert math.isclose(perfect.aa, 1.0)
    assert math.isclose(perfect.kappa, 1.0)
    assert perfect.error_count == 0

    pred = np.array([[0, 1, 2], [2, 2, 0]], dtype=np.int32)
    m = compute_classification_metrics(gt, pred, ignore_zero=True)
    assert math.isclose(m.oa, 0.75)
    assert math.isclose(m.aa, 0.75)
    assert m.error_count == 1
    assert bool(m.error_mask[0, 2]) is True

    empty = compute_classification_metrics(np.zeros((3, 3)), np.zeros((3, 3)), ignore_zero=True)
    assert math.isnan(empty.oa) and math.isnan(empty.aa) and math.isnan(empty.kappa)

    dist = compute_class_distribution(gt, ignore_zero=True)
    assert [item["class_id"] for item in dist] == [1, 2]
    assert sum(item["count"] for item in dist) == 4


def test_line_profile_and_csv(tmp_path):
    plane = np.arange(16, dtype=np.float64).reshape(4, 4)
    profile = sample_line_profile(plane, 0, 0, 3, 0, bands=[0], interpolation="bilinear")
    assert len(profile["distances"]) == 4
    assert np.allclose(profile["values"][0], [0, 1, 2, 3])
    out = export_profile_csv(tmp_path / "profile.csv", profile)
    text = out.read_text(encoding="utf-8")
    assert "distance_px,x,y,band_0" in text

    # 越界与零长度安全
    clamped = sample_line_profile(plane, -2, -2, -2, -2, bands=[0])
    assert len(clamped["distances"]) == 2
    assert np.allclose(clamped["values"][0], [0, 0])


def test_diverging_colormaps():
    grad = np.linspace(0.0, 1.0, 16, dtype=np.float32).reshape(1, 16)
    for name in ("coolwarm", "RdBu", "seismic"):
        rgb = apply_colormap(grad, name)
        assert rgb.shape == (1, 16, 3)
        assert rgb.dtype == np.uint8
        assert not np.array_equal(rgb[0, 0], rgb[0, -1])
