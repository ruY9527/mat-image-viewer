"""Resize 后的像素与光谱原始坐标反算测试。"""

from pathlib import Path

import numpy as np

from app.controllers.image_controller import ImageController
from models.mat_file import MatFile
from models.mat_variable import MatVariable
from models.viewer_settings import ViewerSettings


def _controller_with_resized_cube():
    data = np.arange(2 * 4 * 3, dtype=np.float64).reshape(2, 4, 3)
    mat_file = MatFile(
        path=Path("cube.mat"), variables=[MatVariable("cube", data)]
    )
    settings = ViewerSettings(
        dimension_mode="HWC",
        normalize=False,
        normalize_mode="NONE",
        auto_resize=True,
        output_width=8,
        output_height=4,
    )
    controller = ImageController(settings)
    controller.set_mat_file(mat_file)
    controller.select_variable("cube")
    controller.render()
    return controller, data


def test_resize_coordinates_map_back_to_source_and_clamp():
    controller, _ = _controller_with_resized_cube()

    assert controller.map_display_to_source(0, 0) == (0, 0)
    assert controller.map_display_to_source(7, 3) == (3, 1)
    assert controller.map_display_to_source(100, 100) == (3, 1)
    assert controller.map_display_to_source(-1, 0) == (-1, -1)


def test_pixel_and_spectrum_use_original_values():
    controller, data = _controller_with_resized_cube()

    info = controller.pixel_info(7, 3)
    spectrum = controller.spectrum_at(7, 3)

    assert "X=3" in info
    assert "Y=1" in info
    assert "(disp: 7,3)" in info
    band = controller.result.band
    assert f"Value={data[1, 3, band]:.6g}" in info
    np.testing.assert_array_equal(spectrum, data[1, 3, :])


def test_single_band_has_no_spectrum():
    data = np.arange(6, dtype=np.float32).reshape(2, 3)
    mat_file = MatFile(Path("pan.mat"), [MatVariable("pan", data)])
    controller = ImageController(ViewerSettings())
    controller.set_mat_file(mat_file)
    controller.select_variable("pan")
    controller.render()

    assert controller.spectrum_at(0, 0) is None
