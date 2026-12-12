"""P2 桌面 UI 接入：直方图、手动区间、波长轴、ROI 框选与偏好持久化。"""

from pathlib import Path

import numpy as np
import pytest
from PySide6.QtCore import QSettings

from app.main_window import MainWindow
from models.mat_file import MatFile
from models.mat_variable import MatVariable


@pytest.fixture
def isolated_qsettings(qapp, monkeypatch, tmp_path):
    ini_path = tmp_path / "settings.ini"

    def make_store(*args, **kwargs):
        return QSettings(str(ini_path), QSettings.Format.IniFormat)

    monkeypatch.setattr("app.main_window.QSettings", make_store)
    yield


def _mat_file(with_wavelength=True):
    data = np.arange(6 * 8 * 4, dtype=np.float64).reshape(6, 8, 4)
    variables = [MatVariable("cube", data)]
    if with_wavelength:
        variables.append(MatVariable(
            "wavelength", np.array([400.0, 500.0, 600.0, 700.0])
        ))
    return MatFile(Path("cube.mat"), variables)


def _load(window, mat_file=None):
    mat_file = mat_file or _mat_file()
    window._load_request_id += 1
    window._on_file_loaded(window._load_request_id, mat_file)
    window.select_variable("cube")
    return mat_file


def test_histogram_updates_on_render_and_clear_on_load(qapp, isolated_qsettings):
    window = MainWindow()
    _load(window)

    histogram = window.parameter_panel.histogram._histogram
    assert histogram is not None
    assert int(histogram["counts"].sum()) == 6 * 8  # 当前单波段
    assert window.parameter_panel.histogram._range is not None

    # 新文件自动选中首个变量后会重新计算直方图，不应沿用旧文件区间。
    other = _mat_file()
    other.variables[0] = MatVariable("cube", other.variables[0].data * 10)
    window._load_request_id += 1
    window._on_file_loaded(window._load_request_id, other)
    refreshed = window.parameter_panel.histogram._histogram
    assert int(refreshed["counts"].sum()) == 6 * 8
    assert refreshed["lo"] == pytest.approx(histogram["lo"] * 10)
    window.close()


def test_manual_range_autofill_uses_current_band(qapp, isolated_qsettings):
    window = MainWindow()
    _load(window)
    data = window.image_controller.current_band_data()

    window._auto_fill_manual_range()

    assert window.settings.manual_min == pytest.approx(float(np.nanmin(data)))
    assert window.settings.manual_max == pytest.approx(float(np.nanmax(data)))
    window.close()


def test_wavelength_candidates_detected_and_selectable(qapp, isolated_qsettings):
    window = MainWindow()
    _load(window)

    dialog = window.spectrum_dialog
    assert len(dialog._wavelength_candidates) == 1
    assert dialog.combo_wavelength.count() == 2
    assert dialog.chk_wavelength.isChecked()
    np.testing.assert_allclose(dialog._wavelengths, [400.0, 500.0, 600.0, 700.0])

    dialog.combo_wavelength.setCurrentIndex(0)
    assert not dialog.chk_wavelength.isChecked()
    assert dialog._wavelengths is None
    window.close()


def test_roi_selection_adds_shaded_series_and_overlay(qapp, isolated_qsettings):
    window = MainWindow()
    _load(window)
    window._on_roi_toggled(True)
    assert window.image_viewer._roi_mode

    window._on_roi_selected(1, 2, 4, 5)
    dialog = window.spectrum_dialog
    assert len(dialog.series) == 1
    item = dialog.series[0]
    assert item["kind"] == "roi"
    assert item["std"].shape == (4,)
    assert item["rect"] == (1, 2, 4, 5)
    assert len(window.image_viewer._roi_items) == 1

    window._on_spectrum_closed()
    assert window.image_viewer._roi_items == []
    window.close()


def test_roi_overlay_uses_display_coords_under_resize(qapp, isolated_qsettings):
    window = MainWindow()
    _load(window)
    window.settings.auto_resize = True
    window.settings.output_width = 20
    window.settings.output_height = 16
    window.refresh_render()

    window._on_roi_selected(0, 0, 19, 15)
    item = window.spectrum_dialog.series[0]
    overlay = window.spectrum_dialog.roi_rects[0]

    assert overlay[:4] == (0, 0, 19, 15)  # 显示坐标
    assert item["rect"] != overlay[:4]     # 光谱统计使用原图坐标
    assert 0 <= item["rect"][0] < 8
    assert 0 <= item["rect"][2] < 8
    window.close()


def test_p2_preferences_round_trip(qapp, isolated_qsettings):
    window = MainWindow()
    window.settings.gamma = 1.75
    window.settings.manual_min = 0.25
    window.settings.manual_max = 8.5
    window.settings.percentile_low = 1.0
    window.settings.percentile_high = 99.0
    window.close()

    restored = MainWindow()
    assert restored.settings.gamma == pytest.approx(1.75)
    assert restored.settings.manual_min == pytest.approx(0.25)
    assert restored.settings.manual_max == pytest.approx(8.5)
    assert restored.settings.percentile_low == pytest.approx(1.0)
    assert restored.settings.percentile_high == pytest.approx(99.0)
    restored.close()
