"""P1-1 ~ P1-3：CLI、拖拽、QSettings 持久化、快捷键与 Ctrl+C 测试。"""

from pathlib import Path

import numpy as np
import pytest
from PySide6.QtCore import QSettings, QUrl
from PySide6.QtGui import QAction, QGuiApplication
from PySide6.QtWidgets import QApplication

import config
from app.dialogs.settings_dialog import SettingsDialog
from app.main_window import MainWindow
from main import _startup_paths
from models.mat_file import MatFile
from models.mat_variable import MatVariable

TESTDATA = Path(__file__).parents[1] / "testdata"


@pytest.fixture
def isolated_qsettings(qapp, monkeypatch, tmp_path):
    """将 QSettings 指向临时 ini 文件，避免污染用户配置与其他测试。"""
    ini_path = tmp_path / "settings.ini"

    def make_store(*args, **kwargs):
        return QSettings(str(ini_path), QSettings.Format.IniFormat)

    monkeypatch.setattr("app.main_window.QSettings", make_store)
    yield


def _make_mat_file():
    data = np.arange(4 * 4 * 3, dtype=np.float64).reshape(4, 4, 3)
    return MatFile(Path("cube.mat"), [MatVariable("cube", data)])


def _load_variable(window):
    mat_file = _make_mat_file()
    window._load_request_id += 1
    window._on_file_loaded(window._load_request_id, mat_file)
    window.select_variable("cube")


def test_pure_layers_do_not_import_pyside6():
    root = Path(__file__).parents[1]
    for layer in ("core", "models", "utils"):
        for path in (root / layer).rglob("*.py"):
            source = path.read_text(encoding="utf-8")
            assert "from PySide6" not in source, path
            assert "import PySide6" not in source, path


def test_startup_paths_ignore_qt_flags_and_keep_missing_paths():
    paths = _startup_paths(
        ["--platform", "offscreen", str(TESTDATA / "demo_hwc.mat"), "missing.mat"]
    )
    assert paths[0] == TESTDATA / "demo_hwc.mat"
    assert paths[1] == Path("missing.mat")
    assert all(not str(p).startswith("-") for p in paths)


def test_open_paths_expands_folders_and_reports_invalid(qapp, isolated_qsettings):
    window = MainWindow()
    window._open_paths([TESTDATA, Path("missing.mat")])

    assert window.file_browser.list.count() == 3
    assert "忽略 1 个无效路径" in window.statusBar().currentMessage()
    window.close()


def test_drag_enter_and_drop_accept_mat_files(qapp, isolated_qsettings):
    window = MainWindow()

    class FakeMime:
        def hasUrls(self):
            return True

        def urls(self):
            return [
                QUrl.fromLocalFile(str(TESTDATA / "demo_hwc.mat")),
                QUrl.fromLocalFile(str(TESTDATA)),
            ]

    class FakeEvent:
        def __init__(self):
            self.accepted = False

        def mimeData(self):
            return FakeMime()

        def acceptProposedAction(self):
            self.accepted = True

    enter = FakeEvent()
    window.dragEnterEvent(enter)
    assert enter.accepted

    drop = FakeEvent()
    window.dropEvent(drop)
    assert drop.accepted
    assert window.file_browser.list.count() >= 3
    window.close()


def test_window_and_display_preferences_survive_restart(qapp, isolated_qsettings):
    first = MainWindow()
    first.settings.colormap = "viridis"
    first.settings.dimension_mode = "CHW"
    first.settings.show_colorbar = True
    first.settings.complex_mode = "PHASE"
    first.settings.percentile_low = 3.0
    first.settings.percentile_high = 97.0
    first.file_controller.set_limits(7, 256)
    config.DEFAULT_PATH = str(TESTDATA)
    config.RECURSIVE_SEARCH = True
    first.close()

    second = MainWindow()
    assert second.settings.colormap == "viridis"
    assert second.settings.dimension_mode == "CHW"
    assert second.settings.show_colorbar is True
    assert second.settings.complex_mode == "PHASE"
    assert second.settings.percentile_low == 3.0
    assert second.settings.percentile_high == 97.0
    assert second.file_controller.max_items == 7
    assert second.file_controller.max_bytes == 256 * 1024 * 1024
    assert Path(config.DEFAULT_PATH) == TESTDATA
    assert config.RECURSIVE_SEARCH is True

    # 恢复默认：清掉持久化配置并回到 config.FACTORY_DEFAULTS
    dialog = SettingsDialog(second)
    dialog.btn_reset.click()
    dialog.accept()
    assert config.DEFAULT_PATH == config.FACTORY_DEFAULTS["DEFAULT_PATH"]
    assert config.RECURSIVE_SEARCH is False
    assert second.file_controller.max_items == config.FACTORY_DEFAULTS["FILE_CACHE_MAX_ITEMS"]
    second.close()


def test_shortcuts_are_registered_and_act_on_current_view(qapp, isolated_qsettings):
    window = MainWindow()
    shortcuts = {
        action.shortcut().toString()
        for action in window.findChildren(QAction)
    }
    assert {"Ctrl+C", "Left", "Right", "PgUp", "PgDown", "Space", "Esc"} <= shortcuts

    _load_variable(window)
    initial_band = window.settings.band_index
    window._step_band(1)
    assert window.settings.band_index == initial_band + 1
    window._step_band(-1)
    assert window.settings.band_index == initial_band

    window.copy_image()
    clipboard_image = QGuiApplication.clipboard().mimeData().hasImage()
    assert clipboard_image
    assert "已复制当前图像到剪贴板" in window.statusBar().currentMessage()

    # 输入框聚焦时快捷键不应误触
    from PySide6.QtWidgets import QLineEdit

    window.show()
    edit = QLineEdit(window)
    edit.show()
    edit.setFocus()
    QApplication.processEvents()
    assert QApplication.focusWidget() is edit
    window._step_band(1)
    assert window.settings.band_index == initial_band
    window.close()


def test_image_viewer_reset_zoom_and_file_stepping(qapp, isolated_qsettings):
    window = MainWindow()
    viewer = window.image_viewer
    viewer.set_image(np.zeros((8, 8)), "gray")
    viewer.fit()
    assert viewer.zoom != 1.0
    viewer.reset_zoom()
    assert viewer.zoom == 1.0

    window.file_browser.set_files(
        [TESTDATA / "demo_hwc.mat", TESTDATA / "demo_chw.mat"]
    )
    window._step_file(1)
    assert window.file_browser.list.currentRow() == 1
    window._step_file(1)
    assert window.file_browser.list.currentRow() == 1
    window.close()
