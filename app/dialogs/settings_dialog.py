"""应用设置对话框

管理文件搜索偏好与文件 LRU 缓存上限。
"""

from pathlib import Path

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

        buttons = QDialogButtonBox(
            QDialogButtonBox.StandardButton.Ok
            | QDialogButtonBox.StandardButton.Cancel
        )
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        form.addRow(buttons)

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
        super().accept()
