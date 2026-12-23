"""主窗口

三栏布局:
    左侧   文件列表 + 变量树
    中间   图像显示区
    右侧   参数面板 + 信息面板
    底部   状态栏 (Shape / dtype / 统计 / 像素信息)

GUI 只负责参数修改与结果展示，
数据处理全部委托给 controllers / core。
"""

from pathlib import Path

import numpy as np
from PySide6.QtCore import QMimeData, Qt, QSettings, QThreadPool
from PySide6.QtGui import (
    QAction,
    QDragEnterEvent,
    QDropEvent,
    QGuiApplication,
    QKeySequence,
    QPixmap,
)
from PySide6.QtWidgets import (
    QApplication,
    QFileDialog,
    QLabel,
    QLineEdit,
    QMainWindow,
    QMessageBox,
    QSpinBox,
    QSplitter,
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

import config
from app.controllers.compare_controller import CompareController
from app.controllers.file_controller import FileController
from app.controllers.image_controller import ImageController
from app.dialogs.batch_export_dialog import BatchExportDialog
from app.dialogs.gif_export_dialog import GifExportDialog
from app.dialogs.settings_dialog import SettingsDialog
from app.dialogs.spectrum_dialog import SpectrumDialog
from app.widgets.compare_panel import ComparePanel
from app.widgets.colorbar_widget import ColorbarWidget, compose_colorbar
from app.widgets.compare_viewer import CompareViewer
from app.widgets.file_browser import FileBrowser
from app.workers.file_loader import FileLoadWorker
from app.widgets.image_viewer import ImageViewer
from app.widgets.info_panel import InfoPanel
from app.widgets.parameter_panel import ParameterPanel
from app.widgets.variable_panel import VariablePanel
from core.dimension_detector import DimensionError
from core.inset_composer import compose_insets
from core.normalizer import Normalizer
from models.inset import InsetBox
from models.viewer_settings import ViewerSettings
from app.utils import qt_image as image_utils


class MainWindow(QMainWindow):
    def __init__(self, startup_paths: list | None = None):
        super().__init__()
        self.setWindowTitle(f"{config.APP_NAME} v{config.APP_VERSION}")
        self.resize(config.WINDOW_WIDTH, config.WINDOW_HEIGHT)

        self.settings = ViewerSettings()
        self._settings_store = QSettings("mat-image-viewer", "MATImageViewer")
        self._pending_fit = False
        self._load_request_id = 0
        self._loading = False
        self._workers = {}
        self._cine_timer = None  # Stage 3 使用；提前占位避免重复初始化
        self._spectra = []       # Stage 3 多点光谱；提前占位
        self.cache_status_label = QLabel()
        self.statusBar().addPermanentWidget(self.cache_status_label)
        self.file_controller = FileController(
            on_cache_changed=self._on_cache_changed
        )
        self.file_controller.load_preferences(self._settings_store)
        self.image_controller = ImageController(self.settings)
        self.compare_controller = CompareController(
            self.settings,
            self.file_controller.load,
            lambda: self.image_controller.result,
        )
        self.spectrum_dialog = SpectrumDialog(self)

        self._build_actions()
        self._build_layout()
        self._connect_signals()
        self._restore_preferences()

        if startup_paths:
            self._open_paths(startup_paths)
        else:
            self.statusBar().showMessage("请打开数据文件或文件夹")

    # ==========================================================
    # 拖拽打开
    # ==========================================================

    def dragEnterEvent(self, event: QDragEnterEvent):
        mime: QMimeData = event.mimeData()
        if mime.hasUrls() and any(
            self._is_openable_path(Path(url.toLocalFile()))
            for url in mime.urls()
        ):
            event.acceptProposedAction()
        else:
            super().dragEnterEvent(event)

    def dropEvent(self, event: QDropEvent):
        paths = [Path(url.toLocalFile()) for url in event.mimeData().urls()]
        openable = [p for p in paths if self._is_openable_path(p)]
        invalid = [p for p in paths if not self._is_openable_path(p)]
        if openable:
            self._open_paths(openable)
            event.acceptProposedAction()
        if invalid:
            self.statusBar().showMessage(
                f"已忽略 {len(invalid)} 个不支持的路径（仅接受受支持的数据文件或文件夹）"
            )

    @staticmethod
    def _is_openable_path(path: Path) -> bool:
        return path.is_dir() or (
            path.is_file() and path.suffix.lower() in config.SUPPORTED_EXTENSIONS
        )

    def _open_paths(self, paths: list):
        """CLI 参数与拖拽共用入口：展开目录、过滤文件并载入首个。"""
        files = []
        invalid = 0
        recursive = config.RECURSIVE_SEARCH
        for raw in paths:
            path = Path(raw).expanduser()
            if path.is_dir():
                files.extend(self.file_controller.list_mat_files(path))
            elif path.is_file() and path.suffix.lower() in config.SUPPORTED_EXTENSIONS:
                files.append(path)
            else:
                invalid += 1
        # 保序去重
        seen = set()
        unique_files = []
        for path in files:
            key = str(path.resolve())
            if key not in seen:
                seen.add(key)
                unique_files.append(path)
        if not unique_files:
            if invalid:
                self.statusBar().showMessage(
                    f"未找到可打开的数据文件（忽略 {invalid} 个无效路径）"
                )
            return
        self.file_browser.set_files(unique_files)
        if invalid:
            self.statusBar().showMessage(
                f"已载入 {len(unique_files)} 个文件，忽略 {invalid} 个无效路径"
            )

    # ==========================================================
    # UI 构建
    # ==========================================================

    def _build_actions(self):
        self.action_open_file = QAction("打开文件", self)
        self.action_open_file.setShortcut(QKeySequence.StandardKey.Open)
        self.action_open_file.triggered.connect(self.open_file)

        self.action_open_folder = QAction("打开文件夹", self)
        self.action_open_folder.setShortcut("Ctrl+Shift+O")
        self.action_open_folder.triggered.connect(self.open_folder)

        self.action_fit = QAction("Fit", self)
        self.action_fit.setShortcut("Ctrl+0")
        self.action_fit.triggered.connect(self._fit_image)

        self.action_save = QAction("保存图片", self)
        self.action_save.setShortcut(QKeySequence.StandardKey.Save)
        self.action_save.triggered.connect(self.save_image)

        self.action_batch_export = QAction("批量导出", self)
        self.action_batch_export.setShortcut("Ctrl+Shift+S")
        self.action_batch_export.setToolTip("批量导出变量、文件列表或波段/帧序列")
        self.action_batch_export.triggered.connect(self.open_batch_export)

        self.action_gif_export = QAction("导出 GIF", self)
        self.action_gif_export.setToolTip("将 3D 波段或 4D 帧序列导出为 GIF 动图")
        self.action_gif_export.triggered.connect(self.open_gif_export)

        self.action_compare = QAction("对比模式", self)
        self.action_compare.setShortcut("Shift+C")
        self.action_compare.setCheckable(True)
        self.action_compare.toggled.connect(self._on_compare_toggled)

        self.action_roi = QAction("框选 ROI", self)
        self.action_roi.setShortcut("R")
        self.action_roi.setCheckable(True)
        self.action_roi.setToolTip("开启后在图像上拖拽框选 ROI，生成平均光谱 ±1 std")
        self.action_roi.toggled.connect(self._on_roi_toggled)

        self.action_inset = QAction("放大框", self)
        self.action_inset.setShortcut("I")
        self.action_inset.setCheckable(True)
        self.action_inset.setToolTip("开启后在图像上拖拽添加局部放大画中画（最多 2 个）")
        self.action_inset.toggled.connect(self._on_inset_toggled)

        self.action_clear_insets = QAction("清空放大框", self)
        self.action_clear_insets.triggered.connect(self._clear_insets)

        self.action_settings = QAction("设置", self)
        self.action_settings.triggered.connect(self._open_settings_dialog)

        self.action_clear_cache = QAction("清理缓存", self)
        self.action_clear_cache.triggered.connect(self.clear_file_cache)

        # 高频快捷键。输入框/数值框获得焦点时不触发，避免误改快捷键语义。
        self._add_shortcut("复制图像", "Ctrl+C", self.copy_image)
        self._add_shortcut("上一波段", "Left", lambda: self._step_band(-1))
        self._add_shortcut("上一波段", "[", lambda: self._step_band(-1))
        self._add_shortcut("下一波段", "Right", lambda: self._step_band(1))
        self._add_shortcut("下一波段", "]", lambda: self._step_band(1))
        self._add_shortcut("上一帧", "Shift+Left", lambda: self._step_frame(-1))
        self._add_shortcut("下一帧", "Shift+Right", lambda: self._step_frame(1))
        self._add_shortcut("上一个文件", "PgUp", lambda: self._step_file(-1))
        self._add_shortcut("下一个文件", "PgDown", lambda: self._step_file(1))
        self._add_shortcut("1:1 缩放", "1", self.image_viewer_1to1)
        self._add_shortcut("适应窗口", "0", self._fit_image)
        self._add_shortcut("适应窗口", "F", self._fit_image)
        self._add_shortcut("放大", "+", self.image_viewer_zoom_in)
        self._add_shortcut("放大", "=", self.image_viewer_zoom_in)
        self._add_shortcut("缩小", "-", self.image_viewer_zoom_out)
        self._add_shortcut("播放波段", "Space", self._toggle_cine)
        self._add_shortcut("停止播放", "Esc", self._stop_cine)

        toolbar = self.addToolBar("主工具栏")
        toolbar.setMovable(False)
        toolbar.addAction(self.action_open_file)
        toolbar.addAction(self.action_open_folder)
        toolbar.addSeparator()
        toolbar.addAction(self.action_save)
        toolbar.addAction(self.action_batch_export)
        toolbar.addAction(self.action_gif_export)
        toolbar.addAction(self.action_fit)
        toolbar.addAction(self.action_compare)
        toolbar.addAction(self.action_roi)
        toolbar.addAction(self.action_inset)
        toolbar.addAction(self.action_clear_insets)
        toolbar.addSeparator()
        toolbar.addAction(self.action_settings)
        toolbar.addAction(self.action_clear_cache)

    def _build_layout(self):
        # 左侧: 文件列表 + 变量树
        self.file_browser = FileBrowser()
        self.variable_panel = VariablePanel()
        left = QWidget()
        left_layout = QVBoxLayout(left)
        left_layout.setContentsMargins(0, 0, 0, 0)
        left_layout.addWidget(self.file_browser, stretch=1)
        left_layout.addWidget(self.variable_panel, stretch=1)

        # 中间: 图像显示（普通视图 / 对比视图）
        self.image_viewer = ImageViewer()
        self.compare_viewer = CompareViewer()
        self.compare_viewer.hide()
        self.colorbar = ColorbarWidget()
        self.colorbar.hide()

        # 右侧: 参数 + 信息 + 对比控制
        self.parameter_panel = ParameterPanel(self.settings)
        self.info_panel = InfoPanel()
        self.compare_panel = ComparePanel(self.settings)
        self.compare_panel.hide()
        right = QWidget()
        right_layout = QVBoxLayout(right)
        right_layout.setContentsMargins(0, 0, 0, 0)
        right_layout.addWidget(self.parameter_panel, stretch=3)
        right_layout.addWidget(self.info_panel, stretch=2)
        right_layout.addWidget(self.compare_panel, stretch=3)

        self._splitter = QSplitter(Qt.Orientation.Horizontal)
        self._splitter.addWidget(left)
        self._splitter.addWidget(self.image_viewer)
        self._splitter.addWidget(self.compare_viewer)
        self._splitter.addWidget(self.colorbar)
        self._splitter.addWidget(right)
        self._splitter.setStretchFactor(0, 0)
        self._splitter.setStretchFactor(1, 1)
        self._splitter.setStretchFactor(2, 0)
        self._splitter.setSizes([260, 860, 280])

        self.setCentralWidget(self._splitter)

    def _connect_signals(self):
        self.file_browser.file_selected.connect(self.load_mat_file)
        self.variable_panel.variable_selected.connect(self.select_variable)
        self.parameter_panel.settings_changed.connect(self.refresh_render)
        self.image_viewer.pixel_hovered.connect(self._show_pixel_info)
        self.image_viewer.pixel_clicked.connect(self._show_spectrum)
        self.image_viewer.roi_selected.connect(self._on_roi_selected)
        self.image_viewer.inset_selected.connect(self._on_inset_selected)
        self.parameter_panel.auto_range_requested.connect(self._auto_fill_manual_range)
        self.compare_panel.source_selected.connect(self._on_compare_source)
        self.compare_panel.mode_changed.connect(self._on_compare_mode)
        self.compare_panel.options_changed.connect(self._on_compare_options)
        self.compare_panel.swap_requested.connect(self._swap_compare_sources)
        self.spectrum_dialog.finished.connect(self._on_spectrum_closed)
        self.parameter_panel.cine_toggled.connect(self._on_cine_toggled)
        self.parameter_panel.cine_fps_changed.connect(self._on_cine_fps_changed)

    # ==========================================================
    # 用户偏好持久化
    # ==========================================================

    def _restore_preferences(self):
        """恢复窗口几何、Splitter 比例与常用显示偏好。"""
        store = self._settings_store
        geometry = store.value("window/geometry")
        if geometry is not None:
            self.restoreGeometry(geometry)
        state = store.value("window/splitter_state")
        if state is not None:
            self._splitter.restoreState(state)

        s = self.settings
        s.dimension_mode = store.value(
            "display/dimension_mode", s.dimension_mode, type=str
        )
        s.colormap = store.value("display/colormap", s.colormap, type=str)
        s.normalize_mode = store.value(
            "display/normalize_mode", s.normalize_mode, type=str
        )
        s.percentile_low = float(
            store.value(
                "display/percentile_low", s.percentile_low, type=float
            )
        )
        s.percentile_high = float(
            store.value(
                "display/percentile_high", s.percentile_high, type=float
            )
        )
        s.gamma = float(store.value("display/gamma", s.gamma, type=float))
        for key, attribute in (
            ("display/manual_min", "manual_min"),
            ("display/manual_max", "manual_max"),
        ):
            stored = store.value(key)
            if stored is not None:
                try:
                    setattr(s, attribute, float(stored))
                except (TypeError, ValueError):
                    pass
        s.complex_mode = store.value(
            "display/complex_mode", s.complex_mode, type=str
        )
        s.interpolation = store.value(
            "display/interpolation", s.interpolation, type=str
        )
        s.show_colorbar = bool(
            store.value("display/show_colorbar", s.show_colorbar, type=bool)
        )
        self.parameter_panel.sync_from_settings()
        self.parameter_panel.set_channel_count(
            max(1, self.image_controller.channel_count())
        )

    def _save_preferences(self):
        store = self._settings_store
        store.setValue("window/geometry", self.saveGeometry())
        store.setValue("window/splitter_state", self._splitter.saveState())

        s = self.settings
        store.setValue("display/dimension_mode", s.dimension_mode)
        store.setValue("display/colormap", s.colormap)
        store.setValue("display/normalize_mode", s.normalize_mode)
        store.setValue("display/percentile_low", s.percentile_low)
        store.setValue("display/percentile_high", s.percentile_high)
        store.setValue("display/gamma", s.gamma)
        for key, value in (
            ("display/manual_min", s.manual_min),
            ("display/manual_max", s.manual_max),
        ):
            if value is None:
                store.remove(key)
            else:
                store.setValue(key, value)
        store.setValue("display/complex_mode", s.complex_mode)
        store.setValue("display/interpolation", s.interpolation)
        store.setValue("display/show_colorbar", s.show_colorbar)
        self.file_controller.save_preferences(store)
        store.sync()

    # ==========================================================
    # 文件加载
    # ==========================================================

    def open_file(self):
        path = self.file_controller.ask_open_file(self)
        if path is not None:
            self.file_browser.set_files([path])

    def open_folder(self):
        files = self.file_controller.ask_open_folder(self)
        if not files:
            self.statusBar().showMessage("所选文件夹中没有受支持的数据文件")
            return
        self.file_browser.set_files(files)

    def load_mat_file(self, path: str):
        """启动后台读取；每次新选择递增编号，忽略过期完成事件。"""
        self._load_request_id += 1
        request_id = self._load_request_id
        cached = self.file_controller.cached(path)
        if cached is not None:
            # 缓存命中仍走统一完成路径，保持首次 Fit 与状态栏行为一致。
            self._on_file_loaded(request_id, cached)
            return

        self._set_loading(True)
        self.statusBar().showMessage(f"正在加载 {Path(path).name} …")
        worker = FileLoadWorker(path, request_id)
        worker.signals.loaded.connect(self._on_file_loaded)
        worker.signals.failed.connect(self._on_file_failed)
        self._workers[request_id] = worker
        QThreadPool.globalInstance().start(worker)

    def _on_file_loaded(self, request_id: int, mat_file):
        self._workers.pop(request_id, None)
        if request_id != self._load_request_id:
            return
        self._set_loading(False)
        self._stop_cine()
        self.file_controller.remember(mat_file.path, mat_file)
        self.image_controller.set_mat_file(mat_file)
        self._pending_fit = False
        self.image_viewer.clear()
        self.spectrum_dialog.clear_points()
        self.image_viewer.set_markers([])
        self.image_viewer.set_roi_rects([])
        self.parameter_panel.set_histogram(None)
        self.info_panel.clear()
        self.info_panel.update_info({"file": mat_file.path.name})
        self.variable_panel.set_mat_file(mat_file)
        self.statusBar().showMessage(
            f"已加载 {mat_file.path.name}  ({mat_file.format} 格式，"
            f"{len(mat_file.variables)} 个变量)"
        )

    def _on_file_failed(self, request_id: int, error_type: str, message: str):
        self._workers.pop(request_id, None)
        if request_id != self._load_request_id:
            return
        self._set_loading(False)
        # 失败时保留当前图像、参数与文件变量状态
        self.statusBar().showMessage(f"读取失败: {message}")
        QMessageBox.critical(self, "读取失败", f"{error_type}: {message}")

    def _set_loading(self, loading: bool):
        if loading != self._loading:
            if loading:
                QApplication.setOverrideCursor(Qt.CursorShape.WaitCursor)
            else:
                QApplication.restoreOverrideCursor()
            self._loading = loading
        for widget in (
            self.file_browser,
            self.variable_panel,
            self.parameter_panel,
            self.action_settings,
            self.action_clear_cache,
        ):
            widget.setEnabled(not loading)

    def _on_cache_changed(self, size_bytes: int):
        info = self.file_controller.cache_info()
        size_mb = size_bytes / (1024 * 1024)
        self.cache_status_label.setText(
            f"缓存 {size_mb:.1f} MB | {info['count']}/{info['max_items']} 文件"
        )

    def clear_file_cache(self):
        self.file_controller.clear_cache()
        self.statusBar().showMessage("文件缓存已释放")

    def closeEvent(self, event):
        # 关闭期间到达的结果不再更新界面；短暂等待避免工作线程访问退出资源。
        self._load_request_id += 1
        self._stop_cine()
        self._set_loading(False)
        self._workers.clear()
        QThreadPool.globalInstance().waitForDone(3000)
        self._save_preferences()
        super().closeEvent(event)

    # ==========================================================
    # 变量选择与渲染
    # ==========================================================

    def select_variable(self, name: str):
        self._stop_cine()
        self.spectrum_dialog.clear_points()
        self.image_viewer.set_markers([])
        self.image_viewer.set_roi_rects([])
        try:
            variable = self.image_controller.select_variable(name)
        except Exception as exc:
            QMessageBox.warning(self, "变量错误", str(exc))
            return

        self._pending_fit = True
        # 复数投影控件仅对复数变量可见（读取 data 与后续 channel_count 共用缓存）
        self.parameter_panel.set_complex_enabled(np.iscomplexobj(variable.data))
        channels = self.image_controller.channel_count()
        self.parameter_panel.update_frame_count(
            self.image_controller.frame_count(), reset_frame=True
        )
        # set_channel_count 会触发 settings_changed → refresh_render
        self.parameter_panel.set_channel_count(channels)
        # 自动波长轴：同文件中名称/长度匹配的 1D 变量；多候选时可在光谱窗口下拉切换。
        self.spectrum_dialog.set_wavelength_candidates(
            self.image_controller.wavelength_candidates()
        )
        self.info_panel.update_info(
            {"variable": name, "shape": variable.shape, "dtype": variable.dtype}
        )
        # v7.3 数据在首次选择变量时才加载，此时更新真实缓存占用
        self.file_controller.refresh_cache()

    def refresh_render(self):
        if self.image_controller.variable is None:
            return
        channels = self.image_controller.channel_count()
        self.parameter_panel.update_channel_count(channels, reset_band=False)
        self.parameter_panel.update_frame_count(self.image_controller.frame_count())
        try:
            result = self.image_controller.render()
        except DimensionError as exc:
            self.statusBar().showMessage(f"渲染失败: {exc}")
            return
        except Exception as exc:
            self.statusBar().showMessage(f"渲染失败: {exc}")
            return

        if result.is_rgb:
            self._stop_cine()

        show_colorbar = self.settings.show_colorbar and not result.is_rgb
        self.colorbar.setVisible(show_colorbar)
        if show_colorbar:
            self.colorbar.set_range(result.display_range, self.settings.colormap)

        band_data = self.image_controller.current_band_data()
        self.parameter_panel.set_histogram(
            Normalizer.compute_histogram(band_data) if band_data is not None else None,
            result.display_range,
        )

        display_image = self._compose_display_insets(result.image, result)
        if self._pending_fit:
            self.image_viewer.show_image(display_image, self.settings.colormap)
            self._pending_fit = False
        else:
            self.image_viewer.set_image(display_image, self.settings.colormap)

        band_text = (
            f"R{result.bands_used[0]}/G{result.bands_used[1]}/B{result.bands_used[2]}"
            if result.is_rgb
            else f"{result.band} / {result.channels - 1}"
        )
        self.info_panel.update_info(
            {
                "dimension": result.layout,
                "band": band_text,
                "frame": (
                    f"{result.frame} / {result.frames - 1}"
                    if result.frames > 1 else "-"
                ),
                "min": f"{result.stats['min']:.6g}",
                "max": f"{result.stats['max']:.6g}",
                "mean": f"{result.stats['mean']:.6g}",
                "std": f"{result.stats['std']:.6g}",
            }
        )

        variable = self.image_controller.variable
        shape_text = "×".join(str(s) for s in variable.shape)
        frame_text = (
            f" | Frame {result.frame + 1}/{result.frames}"
            if result.frames > 1 else ""
        )
        self.statusBar().showMessage(
            f"Shape: {shape_text} | {variable.dtype} | "
            f"Min {result.stats['min']:.4g} | Max {result.stats['max']:.4g} | "
            f"Band {band_text}{frame_text}"
        )
        self.compare_controller.invalidate()
        self._refresh_compare()

    # ==========================================================
    # 双图对比
    # ==========================================================

    def _on_compare_toggled(self, enabled: bool):
        self.settings.compare_enabled = enabled
        if enabled:
            self.image_viewer.hide()
            self.compare_viewer.show()
            self.compare_panel.show()
            paths = [
                self.file_browser.list.item(index).data(0x0100)
                for index in range(self.file_browser.list.count())
            ]
            self.compare_panel.set_files(paths)
            mat_file = self.image_controller.mat_file
            if mat_file is not None and self.compare_controller.secondary_result is None:
                names = [variable.name for variable in mat_file.image_variables()]
                current = (
                    self.image_controller.variable.name
                    if self.image_controller.variable is not None else None
                )
                index = names.index(current) if current in names else -1
                if len(names) > 1 and index + 1 < len(names):
                    self._on_compare_source(str(mat_file.path), names[index + 1])
        else:
            self.compare_viewer.hide()
            self.compare_panel.hide()
            self.image_viewer.show()
        self._refresh_compare()

    def _on_compare_source(self, path: str, name: str):
        if not path:
            return
        if not name:
            try:
                mat_file = self.file_controller.load(path)
            except Exception as exc:
                self.statusBar().showMessage(f"对比源读取失败: {exc}")
                return
            names = [variable.name for variable in mat_file.image_variables()]
            self.compare_panel.combo_variable.blockSignals(True)
            self.compare_panel.set_variables(names)
            self.compare_panel.combo_variable.blockSignals(False)
            if names:
                self._on_compare_source(path, names[0])
            return
        try:
            self.compare_controller.select_secondary(path, name)
        except Exception as exc:
            self.statusBar().showMessage(f"对比源加载失败: {exc}")
            return
        self._refresh_compare()

    def _on_compare_mode(self, mode: str):
        self.settings.compare_mode = mode
        self.compare_viewer.set_mode(mode)
        self._refresh_compare()

    def _on_compare_options(self):
        self.compare_controller.invalidate()
        self._refresh_compare()

    def _refresh_compare(self):
        if not self.settings.compare_enabled:
            return
        if self.compare_controller.secondary_result is None:
            self.compare_viewer.clear()
            self.compare_panel.set_metrics("")
            return
        try:
            image_a, image_b, diff = self.compare_controller.display_pair()
            primary = self.image_controller.result
            if primary is not None:
                image_a = self._compose_display_insets(image_a, primary)
                image_b = self._compose_display_insets(image_b, primary)
            self.compare_viewer.set_images(
                image_a, image_b, diff, self.settings.colormap
            )
        except Exception as exc:
            self.statusBar().showMessage(f"对比渲染失败: {exc}")
        self.compare_panel.set_metrics(self.compare_controller.metrics_text())

    def _swap_compare_sources(self):
        primary_file = self.image_controller.mat_file
        primary_variable = self.image_controller.variable
        secondary_path = self.compare_controller.secondary_path
        secondary_name = self.compare_controller.secondary_variable_name
        if not (
            primary_file and primary_variable and secondary_path and secondary_name
        ):
            return
        try:
            self.compare_controller.select_secondary(
                primary_file.path, primary_variable.name
            )
            mat_file_b = self.file_controller.load(secondary_path)
            self._load_request_id += 1
            self._on_file_loaded(self._load_request_id, mat_file_b)
            self.select_variable(secondary_name)
        except Exception as exc:
            self.statusBar().showMessage(f"交换 A/B 失败: {exc}")

    # ==========================================================
    # 快捷键处理
    # ==========================================================

    def _add_shortcut(self, text: str, key: str, slot):
        action = QAction(text, self)
        action.setShortcut(QKeySequence(key))
        action.triggered.connect(slot)
        self.addAction(action)
        return action

    @staticmethod
    def _typing_in_widget() -> bool:
        widget = QApplication.focusWidget()
        return isinstance(widget, (QLineEdit, QTextEdit, QSpinBox))

    def _current_export_pixmap(self) -> QPixmap:
        """当前渲染结果的 QPixmap；启用放大框/Colorbar 时按序合成。"""
        result = self.image_controller.result
        if result is None:
            return QPixmap()
        image = self._compose_display_insets(result.image, result)
        pixmap = image_utils.ndarray_to_pixmap(image, self.settings.colormap)
        if self.settings.show_colorbar and not result.is_rgb:
            pixmap = compose_colorbar(
                pixmap, result.display_range, self.settings.colormap
            )
        return pixmap

    def _compose_display_insets(self, image: np.ndarray, result) -> np.ndarray:
        """将当前局部放大框合成到 RGB uint8 图像上（纯 core 渲染）。"""
        if not (self.settings.insets_enabled and self.settings.insets):
            return image
        rgb = (
            image_utils.apply_colormap(image, self.settings.colormap)
            if np.ndim(image) == 2
            else image_utils.to_uint8(image)
        )
        raw = result.raw_hwc if result.raw_hwc is not None else result.hwc
        return compose_insets(rgb, self.settings.insets, (raw.shape[1], raw.shape[0]))

    def copy_image(self):
        if self._typing_in_widget():
            return
        pixmap = self._current_export_pixmap()
        if pixmap.isNull():
            self.statusBar().showMessage("当前没有可复制的图像")
            return
        QGuiApplication.clipboard().setPixmap(pixmap)
        self.statusBar().showMessage("已复制当前图像到剪贴板")

    def _step_band(self, delta: int):
        if self._typing_in_widget():
            return
        if self.parameter_panel.step_band(delta):
            self.statusBar().showMessage(
                f"波段 {self.settings.band_index} / "
                f"{max(0, self.image_controller.channel_count() - 1)}"
            )

    def _step_frame(self, delta: int):
        if self._typing_in_widget():
            return
        if self.parameter_panel.step_frame(delta):
            self.statusBar().showMessage(
                f"帧 {self.settings.frame_index + 1} / "
                f"{self.image_controller.frame_count()}"
            )

    def _step_file(self, delta: int):
        if self._typing_in_widget():
            return
        self.file_browser.step_file(delta)

    def image_viewer_1to1(self):
        if self._typing_in_widget():
            return
        self.image_viewer.reset_zoom()

    def image_viewer_zoom_in(self):
        if self._typing_in_widget():
            return
        self.image_viewer.zoom_in()

    def image_viewer_zoom_out(self):
        if self._typing_in_widget():
            return
        self.image_viewer.zoom_out()

    def _toggle_cine(self):
        if self._typing_in_widget():
            return
        self.parameter_panel.btn_cine.toggle()

    def _on_cine_toggled(self, active: bool):
        if not active:
            self._stop_cine()
            return
        result = self.image_controller.result
        dimension = self.parameter_panel.cine_dimension
        supported = result is not None and not result.is_rgb and (
            result.frames > 1 if dimension == "Frame" else result.channels > 1
        )
        if not supported:
            self.parameter_panel.stop_cine()
            self.statusBar().showMessage(f"当前变量不支持 Cine {dimension} 轮播")
            return
        if self._cine_timer is None:
            from PySide6.QtCore import QTimer

            self._cine_timer = QTimer(self)
            self._cine_timer.timeout.connect(self._cine_step)
        self._cine_timer.start(max(10, int(1000 / self.parameter_panel.cine_fps)))
        self.statusBar().showMessage(
            f"Cine {dimension} 轮播中 ({self.parameter_panel.cine_fps} FPS)"
        )

    def _on_cine_fps_changed(self, _fps: int):
        if self._cine_timer is not None and self._cine_timer.isActive():
            self._cine_timer.setInterval(max(10, int(1000 / self.parameter_panel.cine_fps)))

    def _cine_step(self):
        result = self.image_controller.result
        dimension = self.parameter_panel.cine_dimension
        if result is None or result.is_rgb:
            self._stop_cine()
            return
        is_frame = dimension == "Frame"
        total = result.frames if is_frame else result.channels
        if total < 2:
            self._stop_cine()
            return
        current = self.settings.frame_index if is_frame else self.settings.band_index
        next_index = current + 1
        if next_index >= total:
            if not self.parameter_panel.cine_loop:
                self._stop_cine()
                return
            next_index = 0
        if is_frame:
            self.parameter_panel.set_frame(next_index)
        else:
            self.parameter_panel.set_band(next_index)

    def _stop_cine(self):
        timer = self._cine_timer
        if timer is not None and timer.isActive():
            timer.stop()
        if hasattr(self, "parameter_panel"):
            self.parameter_panel.stop_cine()

    # ==========================================================
    # 图像交互
    # ==========================================================

    def _fit_image(self):
        if self._typing_in_widget():
            return
        self.image_viewer.fit()

    # ----------------------------------------------------------
    # 保存当前渲染图片
    # ----------------------------------------------------------

    def save_image(self):
        """按当前参数将渲染结果保存为图片（所见即所得）"""
        result = self.image_controller.result
        if result is None:
            QMessageBox.information(self, "保存图片", "请先加载并选择一个变量")
            return

        default_name = self._default_image_name(result)
        path, _ = QFileDialog.getSaveFileName(
            self,
            "保存图片",
            str(Path(config.DEFAULT_PATH) / default_name),
            "PNG 图片 (*.png);;JPEG 图片 (*.jpg);;BMP 图片 (*.bmp);;TIFF 图片 (*.tif *.tiff)",
        )
        if not path:
            return

        try:
            pixmap = self._current_export_pixmap()
            if not pixmap.save(str(path)):
                raise IOError(f"图片保存失败: {path}")
        except Exception as exc:
            QMessageBox.critical(self, "保存失败", str(exc))
            return
        self.statusBar().showMessage(f"图片已保存: {path}")

    def _default_image_name(self, result) -> str:
        """根据当前文件/变量/波段生成默认文件名"""
        parts = []
        mat_file = self.image_controller.mat_file
        if mat_file is not None:
            parts.append(mat_file.path.stem)
        variable = self.image_controller.variable
        if variable is not None:
            parts.append(variable.name.replace("/", "_"))
        if result.is_rgb:
            r, g, b = result.bands_used
            parts.append(f"RGB_r{r}_g{g}_b{b}")
        elif result.channels > 1:
            parts.append(f"band{result.band}")
        return "_".join(parts) + ".png"

    def _show_pixel_info(self, x: int, y: int):
        if x < 0:
            return
        text = self.image_controller.pixel_info(x, y)
        if text:
            self.statusBar().showMessage(text)

    def _show_spectrum(self, x: int, y: int):
        spectrum = self.image_controller.spectrum_at(x, y)
        if spectrum is None:
            return
        x_src, y_src = self.image_controller.map_display_to_source(x, y)
        if not self.spectrum_dialog.add_point(spectrum, x_src, y_src):
            self.statusBar().showMessage("最多同时对比 12 个采样点")
            return
        self.spectrum_dialog.show()
        self.spectrum_dialog.raise_()
        self.image_viewer.set_markers(self.spectrum_dialog.markers)
        self.image_viewer.set_roi_rects(self.spectrum_dialog.roi_rects)

    def _on_spectrum_closed(self):
        self.image_viewer.set_markers([])
        self.image_viewer.set_roi_rects([])

    def _on_roi_toggled(self, enabled: bool):
        if enabled and self.action_inset.isChecked():
            self.action_inset.setChecked(False)
        self.image_viewer.set_roi_mode(enabled)
        self.statusBar().showMessage(
            "ROI 框选模式：在图像上按住左键拖拽矩形" if enabled
            else "已退出 ROI 框选模式"
        )

    def _on_inset_toggled(self, enabled: bool):
        if enabled and self.action_roi.isChecked():
            self.action_roi.setChecked(False)
        self.image_viewer.set_inset_mode(enabled)
        self.statusBar().showMessage(
            "放大框模式：在图像上拖拽矩形添加局部放大画中画（最多 2 个）" if enabled
            else "已退出放大框模式"
        )

    def _on_inset_selected(self, x0: int, y0: int, x1: int, y1: int):
        if len(self.settings.insets) >= config.INSET_MAX_COUNT:
            self.statusBar().showMessage(f"最多同时添加 {config.INSET_MAX_COUNT} 个放大框")
            return
        sx0, sy0 = self.image_controller.map_display_to_source(x0, y0)
        sx1, sy1 = self.image_controller.map_display_to_source(x1, y1)
        if sx0 < 0 or sx1 < 0:
            return
        idx = len(self.settings.insets)
        color = "#ef4444" if idx == 0 else "#22c55e"
        corner = "bottom-right" if idx == 0 else "bottom-left"
        self.settings.insets.append(
            InsetBox(
                id=idx + 1,
                x0=min(sx0, sx1),
                y0=min(sy0, sy1),
                x1=max(sx0, sx1),
                y1=max(sy0, sy1),
                corner=corner,
                borderColor=color,
                borderWidth=2,
                scaleRatio=config.INSET_SCALE_RATIO,
                interpolation="nearest",
            )
        )
        self.settings.insets_enabled = True
        self.refresh_render()
        self.statusBar().showMessage(f"已添加放大框 {idx + 1}/{config.INSET_MAX_COUNT}")

    def _clear_insets(self):
        self.settings.insets.clear()
        self.action_inset.setChecked(False)
        self.refresh_render()
        self.statusBar().showMessage("已清空放大框")

    def open_batch_export(self):
        if self.image_controller.mat_file is None and self.file_browser.list.count() == 0:
            QMessageBox.information(self, "批量导出", "请先打开文件或文件夹")
            return
        paths = [
            Path(self.file_browser.list.item(index).data(0x0100))
            for index in range(self.file_browser.list.count())
        ]
        BatchExportDialog(
            self,
            self.settings,
            self.image_controller.mat_file,
            self.image_controller.variable,
            paths,
            self.image_controller.channel_count(),
            self.image_controller.frame_count(),
        ).exec()

    def open_gif_export(self):
        mat_file = self.image_controller.mat_file
        variable = self.image_controller.variable
        if mat_file is None or variable is None:
            QMessageBox.information(self, "导出 GIF", "请先加载并选择一个变量")
            return
        channels = self.image_controller.channel_count()
        frames = self.image_controller.frame_count()
        if channels <= 1 and frames <= 1:
            QMessageBox.information(self, "导出 GIF", "GIF 动图需要 3D 多波段或 4D 多帧数据")
            return
        GifExportDialog(self, self.settings, mat_file, variable, channels, frames).exec()

    def _on_roi_selected(self, x0: int, y0: int, x1: int, y1: int):
        """显示坐标 → 原图坐标，提取 ROI 均值/标准差并绘制阴影带。"""
        sx0, sy0 = self.image_controller.map_display_to_source(x0, y0)
        sx1, sy1 = self.image_controller.map_display_to_source(x1, y1)
        if sx0 < 0 or sx1 < 0:
            return
        roi = self.image_controller.roi_spectrum(sx0, sy0, sx1, sy1)
        if roi is None:
            return
        if not self.spectrum_dialog.add_roi(
            roi, sx0, sy0, sx1, sy1, display_rect=(x0, y0, x1, y1)
        ):
            self.statusBar().showMessage("光谱序列已达上限（12 条）")
            return
        self.spectrum_dialog.show()
        self.spectrum_dialog.raise_()
        self.image_viewer.set_roi_rects(self.spectrum_dialog.roi_rects)
        self.statusBar().showMessage(
            f"ROI {roi['width']}×{roi['height']} 已加入光谱图（±1 std）"
        )

    def _auto_fill_manual_range(self):
        band_data = self.image_controller.current_band_data()
        if band_data is None or band_data.size == 0:
            self.statusBar().showMessage("暂无可统计的波段数据")
            return
        finite = band_data[np.isfinite(band_data)]
        if finite.size == 0:
            self.statusBar().showMessage("当前波段没有有限值，无法自动填充")
            return
        self.parameter_panel.set_manual_range(float(finite.min()), float(finite.max()))
        self.statusBar().showMessage("已将当前波段 Min/Max 填入手动拉伸区间")

    def _open_settings_dialog(self):
        SettingsDialog(self).exec()
