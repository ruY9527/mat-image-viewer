"""维度切换、RGB 设置与图像转换测试。"""

import numpy as np

from core.image_processor import ImageProcessor
from models.viewer_settings import ViewerSettings
from utils.image_utils import to_uint8


def test_chw_and_hwc_render_same_original_data():
    hwc = np.arange(2 * 4 * 3, dtype=np.float32).reshape(2, 4, 3)
    chw = np.transpose(hwc, (2, 0, 1))
    settings = ViewerSettings(
        dimension_mode="HWC", normalize=False, normalize_mode="NONE"
    )
    processor = ImageProcessor()

    hwc_result = processor.render(hwc, settings)
    settings.dimension_mode = "CHW"
    chw_result = processor.render(chw, settings)

    np.testing.assert_array_equal(hwc_result.hwc, chw_result.hwc)
    np.testing.assert_array_equal(hwc_result.image, chw_result.image)
    assert hwc_result.layout == "HWC"
    assert chw_result.layout == "CHW"


def test_rgb_none_preserves_raw_channels_without_hidden_normalization():
    image = np.stack(
        [
            np.full((2, 2), 10.0),
            np.full((2, 2), 100.0),
            np.full((2, 2), 1000.0),
        ],
        axis=-1,
    )
    settings = ViewerSettings(
        dimension_mode="HWC",
        display_mode="RGB",
        red_band=0,
        green_band=1,
        blue_band=2,
        normalize=False,
        normalize_mode="NONE",
    )

    result = ImageProcessor().render(image, settings)

    np.testing.assert_array_equal(result.image, image)


def test_rgb_normalizer_entry_is_called_once_and_per_channel():
    image = np.random.default_rng(7).normal(size=(3, 4, 3))
    image[:, :, 0] *= 0.01
    image[:, :, 1] *= 100.0
    image[:, :, 2] *= 10000.0
    settings = ViewerSettings(
        dimension_mode="HWC",
        display_mode="RGB",
        normalize=True,
        normalize_mode="MIN_MAX",
    )
    processor = ImageProcessor()
    calls = []
    original = processor._normalizer.normalize

    def spy(*args, **kwargs):
        calls.append(kwargs)
        return original(*args, **kwargs)

    processor._normalizer.normalize = spy
    result = processor.render(image, settings)

    assert len(calls) == 1
    assert calls[0]["per_channel"] is True
    for channel in range(3):
        assert np.isclose(result.image[:, :, channel].min(), 0.0)
        assert np.isclose(result.image[:, :, channel].max(), 1.0)


def test_signed_and_nonfinite_uint8_conversion():
    image = np.array([[-1.0, -0.5, 0.0, 0.5, 1.0, np.nan, np.inf, -np.inf]])

    result = to_uint8(image)

    np.testing.assert_array_equal(
        result, np.array([[0, 63, 127, 191, 255, 0, 255, 0]], dtype=np.uint8)
    )


def test_uint8_conversion_is_idempotent_and_empty_safe():
    image = np.array([[0, 128, 255]], dtype=np.uint8)
    assert to_uint8(image) is image
    assert to_uint8(np.array([])).size == 0
