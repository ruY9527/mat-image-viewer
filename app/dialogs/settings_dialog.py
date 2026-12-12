"""应用设置对话框

管理文件搜索偏好与文件 LRU 缓存上限。
"""

from pathlib import Path

from PySide6.QtCore import QSettings
from PySide6.QtWidgets import (
    QCheckBox,
    QDialog,
    QDialogButtonBox,
    QFileDialog,
    QFormLayout,
    QHBoxLayout,
    QLineEdit,
    QPushButton,
    QSpinBox,
)

import config


class SettingsDialog(QDialog):
    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Settings")

        form = QFormLayout(self)

        path_row = QHBoxLayout()
        self.edit_path = QLineEdit(config.DEFAULT_PATH)
        btn_browse = QPushButton("浏览…")
        btn_browse.clicked.connect(self._browse)
        path_row.addWidget(self.edit_path)
        path_row.addWidget(btn_browse)
        form.addRow("默认路径", path_row)

        self.chk_recursive = QCheckBox("递归搜索子目录中的 .mat 文件")
        self.chk_recursive.setChecked(config.RECURSIVE_SEARCH)
        form.addRow(self.chk_recursive)

        controller = getattr(parent, "file_controller", None)
        info = controller.cache_info() if controller is not None else {}
        self.spin_cache_items = QSpinBox()
        self.spin_cache_items.setRange(1, 1000)
        self.spin_cache_items.setValue(
            info.get("max_items", config.FILE_CACHE_MAX_ITEMS)
        )
        form.addRow("缓存文件数上限", self.spin_cache_items)

        self.spin_cache_mb = QSpinBox()
        self.spin_cache_mb.setRange(1, 1024 * 1024)
        self.spin_cache_mb.setValue(
            info.get("max_bytes", config.FILE_CACHE_MAX_MB * 1024 * 1024)
            // (1024 * 1024)
        )
        form.addRow("缓存内存上限 (MB)", self.spin_cache_mb)

        self.btn_reset = QPushButton("恢复默认设置")
        self.btn_reset.clicked.connect(self._restore_defaults)
        form.addRow(self.btn_reset)

        buttons = QDialogButtonBox(
            QDialogButtonBox.StandardButton.Ok
            | QDialogButtonBox.StandardButton.Cancel
        )
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        form.addRow(buttons)

    @property
    def _store(self) -> QSettings:
        parent = self.parent()
        store = getattr(parent, "_settings_store", None)
        return store if store is not None else QSettings(
            "mat-image-viewer", "MATImageViewer"
        )

    def _restore_defaults(self):
        """清空持久化偏好并回到 config.FACTORY_DEFAULTS。"""
        defaults = config.FACTORY_DEFAULTS
        self._store.clear()
        self.edit_path.setText(defaults["DEFAULT_PATH"])
        self.chk_recursive.setChecked(defaults["RECURSIVE_SEARCH"])
        self.spin_cache_items.setValue(defaults["FILE_CACHE_MAX_ITEMS"])
        self.spin_cache_mb.setValue(defaults["FILE_CACHE_MAX_MB"])

        config.DEFAULT_PATH = defaults["DEFAULT_PATH"]
        config.RECURSIVE_SEARCH = defaults["RECURSIVE_SEARCH"]
        parent = self.parent()
        controller = getattr(parent, "file_controller", None)
        if controller is not None:
            controller.set_limits(
                defaults["FILE_CACHE_MAX_ITEMS"], defaults["FILE_CACHE_MAX_MB"]
            )
            controller.clear_cache()
        settings = getattr(parent, "settings", None)
        panel = getattr(parent, "parameter_panel", None)
        if settings is not None:
            settings.dimension_mode = defaults["DIMENSION_MODE"]
            settings.colormap = defaults["COLORMAP"]
            settings.normalize = defaults["NORMALIZE"]
            settings.normalize_mode = defaults["NORMALIZE_MODE"]
            settings.percentile_low = defaults["PERCENTILE_LOW"]
            settings.percentile_high = defaults["PERCENTILE_HIGH"]
            settings.interpolation = defaults["INTERPOLATION"]
            settings.show_colorbar = defaults["SHOW_COLORBAR"]
            settings.complex_mode = defaults["COMPLEX_MODE"]
        if panel is not None:
            panel.sync_from_settings()

    def _browse(self):
        folder = QFileDialog.getExistingDirectory(
            self, "选择默认路径", self.edit_path.text()
        )
        if folder:
            self.edit_path.setText(folder)

    def accept(self):
        path = self.edit_path.text().strip()
        if path and Path(path).is_dir():
            config.DEFAULT_PATH = path
        config.RECURSIVE_SEARCH = self.chk_recursive.isChecked()
        controller = getattr(self.parent(), "file_controller", None)
        if controller is not None:
            controller.set_limits(
                self.spin_cache_items.value(), self.spin_cache_mb.value()
            )
            # 修改上限后主动释放已缓存文件，下一次访问重新读取
            controller.clear_cache()
            controller.save_preferences(self._store)
            self._store.sync()
        super().accept()
