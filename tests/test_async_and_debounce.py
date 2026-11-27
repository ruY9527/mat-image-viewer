"""P1-2/P1-4：波段防抖、线程池加载、过期结果与失败恢复测试。"""

import time
from pathlib import Path

import numpy as np
from PySide6.QtCore import QEventLoop, QThreadPool, QTimer
from PySide6.QtTest import QTest

from app.dialogs.settings_dialog import SettingsDialog
from app.main_window import MainWindow
from app.widgets.parameter_panel import ParameterPanel
from app.workers.file_loader import FileLoadWorker
from models.mat_file import MatFile
from models.mat_variable import MatVariable
from models.viewer_settings import ViewerSettings


TESTDATA = Path(__file__).parents[1] / "testdata"


def test_band_slider_coalesces_drag_into_one_render(qapp):
    panel = ParameterPanel(ViewerSettings())
    panel.update_channel_count(31)
    emissions = []
    panel.settings_changed.connect(lambda: emissions.append(panel.settings.band_index))

    for band in (3, 4, 5, 6, 7):
        panel.band_slider.setValue(band)
    assert emissions == []
    assert panel.settings.band_index == 7
    QTest.qWait(80)
    assert emissions == [7]
    panel.deleteLater()


def test_other_setting_flushes_pending_band_without_extra_render(qapp):
    panel = ParameterPanel(ViewerSettings())
    panel.update_channel_count(31)
    emissions = []
    panel.settings_changed.connect(lambda: emissions.append(panel.settings.band_index))
    panel.band_slider.setValue(9)
    panel.combo_colormap.setCurrentText("viridis")
    QTest.qWait(80)
    assert emissions == [9]
    panel.deleteLater()


def test_worker_reads_real_file_through_global_thread_pool(qapp):
    worker = FileLoadWorker(TESTDATA / "demo_hwc.mat", request_id=7)
    loaded = []
    failed = []
    loop = QEventLoop()
    timeout = QTimer()
    timeout.setSingleShot(True)
    timeout.timeout.connect(loop.quit)
    worker.signals.loaded.connect(lambda *args: (loaded.append(args), loop.quit()))
    worker.signals.failed.connect(lambda *args: (failed.append(args), loop.quit()))

    QThreadPool.globalInstance().start(worker)
    timeout.start(5000)
    loop.exec()
    assert not failed
    assert loaded and loaded[0][0] == 7
    assert loaded[0][1].get_variable("HSI").shape == (64, 48, 31)


def test_main_window_discards_stale_result_and_restores_after_failure(
    qapp, monkeypatch
):
    window = MainWindow()
    current = MatFile(
        Path("current.mat"), [MatVariable("image", np.ones((4, 5), dtype=float))]
    )
    window._load_request_id = 1
    window._on_file_loaded(1, current)
    original_image = window.image_viewer._pixmap_item.pixmap()
    assert window.image_controller.mat_file is current

    window._load_request_id = 2
    window._set_loading(True)
    assert not window.parameter_panel.isEnabled()
    monkeypatch.setattr(
        "app.main_window.QMessageBox.critical", lambda *args, **kwargs: None
    )
    window._on_file_failed(2, "MatReadError", "bad file")
    assert window.image_controller.mat_file is current
    assert window.image_viewer._pixmap_item.pixmap().cacheKey() == original_image.cacheKey()
    assert window.parameter_panel.isEnabled()

    stale = MatFile(
        Path("stale.mat"), [MatVariable("image", np.zeros((2, 2), dtype=float))]
    )
    window._on_file_loaded(1, stale)
    assert window.image_controller.mat_file is current
    window.file_controller.clear_cache()
    window.close()


def test_settings_dialog_applies_limits_and_clears_cache(qapp):
    window = MainWindow()
    item = MatFile(
        Path("cached.mat"), [MatVariable("image", np.zeros((2, 2), dtype=float))]
    )
    window.file_controller.remember(item.path, item)
    dialog = SettingsDialog(window)
    dialog.spin_cache_items.setValue(3)
    dialog.spin_cache_mb.setValue(2)
    dialog.accept()
    assert window.file_controller.max_items == 3
    assert window.file_controller.max_bytes == 2 * 1024 * 1024
    assert window.file_controller.cache_info()["count"] == 0
    window.close()


def test_main_window_reuses_lru_entry_without_starting_worker(qapp, monkeypatch):
    """A→B→A 的第三次选择直接复用缓存，不再创建读取任务。"""
    window = MainWindow()
    workers = []

    def tracked_worker(*args, **kwargs):
        worker = FileLoadWorker(*args, **kwargs)
        workers.append(worker)
        return worker

    monkeypatch.setattr("app.main_window.FileLoadWorker", tracked_worker)

    def load_and_wait(path):
        window.load_mat_file(str(path))
        deadline = time.monotonic() + 5.0
        while window._loading and time.monotonic() < deadline:
            QTest.qWait(10)
        assert not window._loading
        return window.image_controller.mat_file

    try:
        first = load_and_wait(TESTDATA / "demo_chw.mat")
        load_and_wait(TESTDATA / "demo_hwc.mat")
        assert len(workers) == 2
        repeated = load_and_wait(TESTDATA / "demo_chw.mat")
        assert repeated is first
        assert len(workers) == 2
    finally:
        window.file_controller.clear_cache()
        window.close()


def test_main_window_async_smoke_all_demo_files(qapp):
    """真实窗口逐个加载三份样本，等待后台信号并确认完成渲染。"""
    window = MainWindow()
    window.show()
    try:
        for filename in ("demo_chw.mat", "demo_hwc.mat", "demo_v73.mat"):
            path = TESTDATA / filename
            window.load_mat_file(str(path))
            deadline = time.monotonic() + 5.0
            while window._loading and time.monotonic() < deadline:
                QTest.qWait(10)
            assert not window._loading, filename
            assert window.image_controller.mat_file is not None, filename
            assert window.image_controller.mat_file.path == path, filename
            assert window.image_controller.result is not None, filename
            assert not window.image_viewer._pixmap_item.pixmap().isNull(), filename
    finally:
        window.file_controller.clear_cache()
        window.close()
