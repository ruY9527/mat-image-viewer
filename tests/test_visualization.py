"""P1-5 ~ P1-7：Colorbar、Cine 轮播与非模态多点光谱测试。"""

from pathlib import Path

import numpy as np
import pytest
from PySide6.QtCore import QSettings
from PySide6.QtGui import QColor, QPixmap
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication

from app.dialogs.spectrum_dialog import SpectrumDialog
from app.main_window import MainWindow
from app.widgets.colorbar_widget import ColorbarWidget, compose_colorbar
from app.widgets.image_viewer import ImageViewer
from models.mat_file import MatFile
from models.mat_variable import MatVariable


@pytest.fixture
def isolated_qsettings(qapp, monkeypatch, tmp_path):
    ini_path = tmp_path / "settings.ini"
    monkeypatch.setattr(
        "app.main_window.QSettings",
        lambda *args, **kwargs: QSettings(str(ini_path), QSettings.Format.IniFormat),
    )
    yield


def _load_multiband(window):
    data = np.arange(4 * 4 * 3, dtype=np.float64).reshape(4, 4, 3)
    mat_file = MatFile(Path("cube.mat"), [MatVariable("cube", data)])
    window._load_request_id += 1
    window._on_file_loaded(window._load_request_id, mat_file)
    window.select_variable("cube")
    return mat_file


def test_colorbar_widget_and_export_composition(qapp):
    widget = ColorbarWidget()
    widget.set_range((0.0, 100.0), "viridis")
    assert widget.canvas.pixmap() is not None
    assert not widget.canvas.pixmap().isNull()

    source = QPixmap(40, 120)
    source.fill(QColor("#ffffff"))
    output = compose_colorbar(source, (0.0, 100.0), "viridis")
    assert output.width() == source.width() + 72
    assert compose_colorbar(source, None, "viridis") is source


def test_cine_timer_steps_bands_and_stops_on_variable_change(qapp, isolated_qsettings):
    window = MainWindow()
    _load_multiband(window)
    window.parameter_panel.combo_fps.setCurrentText("20")
    steps = []
    window.parameter_panel.settings_changed.connect(
        lambda: steps.append(window.settings.band_index)
    )

    window.parameter_panel.btn_cine.setChecked(True)
    assert window._cine_timer is not None and window._cine_timer.isActive()
    QTest.qWait(220)
    assert steps  # 波段确实发生了轮播（可能已循环回到起始值）

    window._stop_cine()
    assert not window._cine_timer.isActive()
    stopped = window.settings.band_index
    QTest.qWait(120)
    assert window.settings.band_index == stopped
    window.close()


def test_cine_stops_when_switching_to_rgb(qapp, isolated_qsettings):
    window = MainWindow()
    _load_multiband(window)
    window.parameter_panel.btn_cine.setChecked(True)
    assert window._cine_timer.isActive()

    window.parameter_panel.rb_rgb.setChecked(True)
    QApplication.processEvents()
    assert not window._cine_timer.isActive()
    assert not window.parameter_panel.btn_cine.isChecked()
    window.close()


def test_spectrum_dialog_is_non_modal_and_manages_points(qapp):
    dialog = SpectrumDialog()
    assert not dialog.isModal()

    for index in range(12):
        assert dialog.add_point(np.arange(5, dtype=float), index, index + 1)
    assert not dialog.add_point(np.arange(5), 20, 20)
    assert len(dialog.series) == 12
    assert len(dialog.markers) == 12
    assert dialog.markers[0][2] == "P1"

    dialog.remove_point(0)
    assert len(dialog.series) == 11
    assert dialog.markers[0][2] == "P1"
    dialog.clear_points()
    assert dialog.series == []


def test_image_viewer_markers_are_scene_items(qapp):
    viewer = ImageViewer()
    viewer.set_image(np.zeros((16, 16)), "gray")
    viewer.set_markers([(3, 4, "P1", "#ff0000"), (7, 8, "P2", "#00ff00")])
    assert len(viewer._marker_items) == 6
    viewer.clear()
    assert viewer._marker_items == []
