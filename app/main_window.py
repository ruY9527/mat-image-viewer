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

from PySide6.QtCore import Qt
from PySide6.QtGui import QAction, QKeySequence
from PySide6.QtWidgets import (
    QFileDialog,
    QMainWindow,
    QMessageBox,
    QSplitter,
    QVBoxLayout,
    QWidget,
)

import config
from app.controllers.file_controller import FileController
from app.controllers.image_controller import ImageController
from app.dialogs.settings_dialog import SettingsDialog
from app.dialogs.spectrum_dialog import SpectrumDialog
from app.widgets.file_browser import FileBrowser
from app.widgets.image_viewer import ImageViewer
from app.widgets.info_panel import InfoPanel
from app.widgets.parameter_panel import ParameterPanel
from app.widgets.variable_panel import VariablePanel
from core.dimension_detector import DimensionError
from models.viewer_settings import ViewerSettings
from utils import image_utils


class MainWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle(config.APP_NAME)
        self.resize(config.WINDOW_WIDTH, config.WINDOW_HEIGHT)

        self.settings = ViewerSettings()
        self.file_controller = FileController()
        self.image_controller = ImageController(self.settings)

        self._build_actions()
        self._build_layout()
        self._connect_signals()
        self.statusBar().showMessage("请打开 .mat 文件或文件夹")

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

        self.action_settings = QAction("设置", self)
        self.action_settings.triggered.connect(self._open_settings_dialog)

        toolbar = self.addToolBar("主工具栏")
        toolbar.setMovable(False)
        toolbar.addAction(self.action_open_file)
        toolbar.addAction(self.action_open_folder)
        toolbar.addSeparator()
        toolbar.addAction(self.action_save)
        toolbar.addAction(self.action_fit)
        toolbar.addSeparator()
        toolbar.addAction(self.action_settings)

    def _build_layout(self):
        # 左侧: 文件列表 + 变量树
        self.file_browser = FileBrowser()
        self.variable_panel = VariablePanel()
        left = QWidget()
        left_layout = QVBoxLayout(left)
        left_layout.setContentsMargins(0, 0, 0, 0)
        left_layout.addWidget(self.file_browser, stretch=1)
        left_layout.addWidget(self.variable_panel, stretch=1)

        # 中间: 图像显示
        self.image_viewer = ImageViewer()

        # 右侧: 参数 + 信息
        self.parameter_panel = ParameterPanel(self.settings)
        self.info_panel = InfoPanel()
        right = QWidget()
        right_layout = QVBoxLayout(right)
        right_layout.setContentsMargins(0, 0, 0, 0)
        right_layout.addWidget(self.parameter_panel, stretch=3)
        right_layout.addWidget(self.info_panel, stretch=2)

        splitter = QSplitter(Qt.Orientation.Horizontal)
        splitter.addWidget(left)
        splitter.addWidget(self.image_viewer)
        splitter.addWidget(right)
        splitter.setStretchFactor(0, 0)
        splitter.setStretchFactor(1, 1)
        splitter.setStretchFactor(2, 0)
        splitter.setSizes([260, 860, 280])

        self.setCentralWidget(splitter)

    def _connect_signals(self):
        self.file_browser.file_selected.connect(self.load_mat_file)
        self.variable_panel.variable_selected.connect(self.select_variable)
        self.parameter_panel.settings_changed.connect(self.refresh_render)
        self.image_viewer.pixel_hovered.connect(self._show_pixel_info)
        self.image_viewer.pixel_clicked.connect(self._show_spectrum)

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
            self.statusBar().showMessage("所选文件夹中没有 .mat 文件")
            return
        self.file_browser.set_files(files)

    def load_mat_file(self, path: str):
        try:
            mat_file = self.file_controller.load(path)
        except Exception as exc:
            QMessageBox.critical(
                self, "读取失败", self.file_controller.error_text(exc)
            )
            return
        self.image_controller.set_mat_file(mat_file)
        self.info_panel.update_info({"file": Path(path).name})
        self.variable_panel.set_mat_file(mat_file)
        self.statusBar().showMessage(
            f"已加载 {Path(path).name}  ({mat_file.format} 格式，"
            f"{len(mat_file.variables)} 个变量)"
        )

    # ==========================================================
    # 变量选择与渲染
    # ==========================================================

    def select_variable(self, name: str):
        try:
            variable = self.image_controller.select_variable(name)
        except Exception as exc:
            QMessageBox.warning(self, "变量错误", str(exc))
            return

        channels = self.image_controller.channel_count()
        # set_channel_count 会触发 settings_changed → refresh_render
        self.parameter_panel.set_channel_count(channels)
        self.info_panel.update_info(
            {"variable": name, "shape": variable.shape, "dtype": variable.dtype}
        )

    def refresh_render(self):
        if self.image_controller.variable is None:
            return
        try:
            result = self.image_controller.render()
        except DimensionError as exc:
            self.statusBar().showMessage(f"渲染失败: {exc}")
            return
        except Exception as exc:
            self.statusBar().showMessage(f"渲染失败: {exc}")
            return

        self.image_viewer.set_image(result.image, self.settings.colormap)

        band_text = (
            f"R{result.bands_used[0]}/G{result.bands_used[1]}/B{result.bands_used[2]}"
            if result.is_rgb
            else f"{result.band} / {result.channels - 1}"
        )
        self.info_panel.update_info(
            {
                "dimension": result.layout,
                "band": band_text,
                "min": f"{result.stats['min']:.6g}",
                "max": f"{result.stats['max']:.6g}",
                "mean": f"{result.stats['mean']:.6g}",
                "std": f"{result.stats['std']:.6g}",
            }
        )

        variable = self.image_controller.variable
        shape_text = "×".join(str(s) for s in variable.shape)
        self.statusBar().showMessage(
            f"Shape: {shape_text} | {variable.dtype} | "
            f"Min {result.stats['min']:.4g} | Max {result.stats['max']:.4g} | "
            f"Band {band_text}"
        )

    # ==========================================================
    # 图像交互
    # ==========================================================

    def _fit_image(self):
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
            image_utils.save_image(result.image, path, self.settings.colormap)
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
        dialog = SpectrumDialog(spectrum, x, y, self)
        dialog.exec()

    def _open_settings_dialog(self):
        SettingsDialog(self).exec()
