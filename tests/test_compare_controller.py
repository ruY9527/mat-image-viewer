"""P0：桌面版对比控制器（共享色阶、指标缓存、残差）测试。"""

from pathlib import Path

import numpy as np

from app.controllers.compare_controller import CompareController
from core.image_processor import ImageProcessor
from models.mat_file import MatFile
from models.mat_variable import MatVariable
from models.viewer_settings import ViewerSettings


def _cube(scale=1.0):
    return np.array(
        [
            [
                [((x * 7 + y * 13 + c * 5) % 23) / 23 * scale for c in range(2)]
                for x in range(8)
            ]
            for y in range(8)
        ],
        dtype=np.float64,
    )


def _build(scale_b=1.0, offset_b=0.0):
    data_a = _cube()
    data_b = _cube() * scale_b + offset_b
    files = {
        "a.mat": MatFile(Path("a.mat"), [MatVariable("GT", data_a), MatVariable("Other", data_a)]),
        "b.mat": MatFile(Path("b.mat"), [MatVariable("Pred", data_b)]),
    }
    settings = ViewerSettings(dimension_mode="HWC", normalize=True, normalize_mode="MIN_MAX")
    processor = ImageProcessor()
    primary = processor.render(data_a, settings)

    controller = CompareController(
        settings,
        lambda path: files[Path(path).name],
        lambda: primary,
    )
    controller.select_secondary("b.mat", "Pred")
    return controller, primary, settings


def test_controller_metrics_match_core_and_are_cached():
    controller, primary, settings = _build()
    metrics = controller.metrics()

    assert metrics.shape_match is True
    assert metrics.valid_pixels == primary.hwc.size
    assert controller.metrics() is metrics

    # 切换视图模式只影响绘制，不应重算指标
    settings.compare_mode = "SWIPE"
    assert controller.metrics() is metrics

    # Data Range 变化属于指标输入
    settings.compare_data_range = 255.0
    assert controller.metrics() is not metrics
    assert controller.metrics().data_range == 255.0


def test_shared_scale_maps_b_to_reference_range():
    controller, primary, settings = _build(scale_b=10.0)
    settings.compare_shared_scale = True

    image_a, image_b, _ = controller.display_pair()

    # B 的物理值是 A 的 10 倍；共享 A 的 [0,1] 区间后应被截断，
    # 而不会像独立归一化那样与 A 看起来完全一致。
    assert image_a.shape == image_b.shape
    assert image_b.max() == 1.0
    assert not np.allclose(image_a, image_b, atol=1e-3)


def test_independent_scale_keeps_b_own_normalization():
    controller, primary, settings = _build(scale_b=10.0)
    settings.compare_shared_scale = False

    image_a, image_b, _ = controller.display_pair()

    np.testing.assert_allclose(image_a, image_b, atol=1e-9)


def test_diff_map_respects_gain():
    controller, primary, settings = _build(offset_b=0.05)
    settings.compare_mode = "DIFF"
    settings.compare_shared_scale = False

    _, _, diff_1x = controller.display_pair()
    assert diff_1x is not None
    assert diff_1x.max() == 0.05 or np.isclose(diff_1x.max(), 0.05)

    settings.compare_diff_gain = 4.0
    controller.invalidate()
    _, _, diff_4x = controller.display_pair()
    np.testing.assert_allclose(diff_4x, diff_1x * 4.0, atol=1e-12)


def test_metrics_text_is_markdown_and_handles_missing_source():
    controller, _, _ = _build()
    text = controller.metrics_text()
    assert "| RMSE |" in text
    assert "| PSNR (dB) |" in text

    controller.clear_secondary()
    assert controller.metrics_text() == ""
