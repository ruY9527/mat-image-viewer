"""应用设置对话框

管理文件搜索相关偏好：默认路径、递归搜索。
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
        super().accept()
