"""Phase 1 参数面板、变量选择与图像清空测试。"""

from pathlib import Path

import numpy as np

from app.widgets.image_viewer import ImageViewer
from app.widgets.parameter_panel import ParameterPanel
from app.widgets.variable_panel import VariablePanel
from models.mat_file import MatFile
from models.mat_variable import MatVariable
from models.viewer_settings import ViewerSettings


def test_dimension_update_clamps_bands_without_recursive_signal(qapp):
    settings = ViewerSettings()
    panel = ParameterPanel(settings)
    panel.set_channel_count(31)
    panel.band_slider.setValue(30)
    panel.spin_r.setValue(30)
    panel.spin_g.setValue(29)
    panel.spin_b.setValue(28)
    emissions = []
    panel.settings_changed.connect(lambda: emissions.append(1))

    panel.update_channel_count(3, reset_band=False)

    assert emissions == []
    assert panel.band_slider.maximum() == 2
    assert settings.band_index == 2
    assert (settings.red_band, settings.green_band, settings.blue_band) == (2, 2, 2)


def test_new_variable_emits_once_and_restores_valid_default_bands(qapp):
    panel = ParameterPanel(ViewerSettings())
    emissions = []
    panel.settings_changed.connect(lambda: emissions.append(1))

    panel.set_channel_count(2)

    assert len(emissions) == 1
    assert panel.spin_b.value() == 1
    assert not panel.rb_rgb.isEnabled()
    assert panel.settings.display_mode == "SINGLE_BAND"


def test_normalization_has_one_owner_and_none_disables_it(qapp):
    settings = ViewerSettings(normalize=True, normalize_mode="MIN_MAX")
    panel = ParameterPanel(settings)

    assert not hasattr(panel, "chk_normalize")
    panel.combo_norm_mode.setCurrentText("NONE")
    assert settings.normalize is False
    assert settings.normalize_mode == "NONE"

    panel.combo_norm_mode.setCurrentText("PERCENTILE")
    assert settings.normalize is True
    assert settings.normalize_mode == "PERCENTILE"


def test_variable_panel_selects_first_image_not_first_array(qapp):
    mat_file = MatFile(
        Path("mixed.mat"),
        [
            MatVariable("vector", np.arange(4)),
            MatVariable("image", np.arange(6).reshape(2, 3)),
        ],
    )
    panel = VariablePanel()
    selected = []
    panel.variable_selected.connect(selected.append)

    panel.set_mat_file(mat_file)

    assert selected == ["image"]
    assert panel.tree.currentItem().text(0) == "image"
    assert panel.tree.topLevelItem(0).isDisabled()


def test_image_viewer_clear_removes_residual_pixmap(qapp):
    viewer = ImageViewer()
    viewer.set_image(np.zeros((3, 4), dtype=np.float32))

    viewer.clear()

    assert viewer._pixmap_item.pixmap().isNull()
    assert viewer._image_size == (0, 0)
    assert viewer._to_pixel(type("Pos", (), {"x": lambda self: 0, "y": lambda self: 0})()) == (-1, -1)
