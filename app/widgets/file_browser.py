"""MAT 文件浏览列表"""

from pathlib import Path

from PySide6.QtCore import Signal
from PySide6.QtWidgets import QLabel, QListWidget, QListWidgetItem, QVBoxLayout, QWidget


class FileBrowser(QWidget):
    file_selected = Signal(str)  # 文件完整路径

    def __init__(self, parent=None):
        super().__init__(parent)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(4, 4, 4, 4)

        self.title = QLabel("MAT Files (0)")
        self.list = QListWidget()

        layout.addWidget(self.title)
        layout.addWidget(self.list)

        self.list.currentItemChanged.connect(self._on_current_changed)

    def set_files(self, paths: list):
        """设置文件列表，paths 为 Path 列表"""
        self.list.clear()
        for p in paths:
            item = QListWidgetItem(Path(p).name)
            item.setData(0x0100, str(p))  # Qt.UserRole
            item.setToolTip(str(p))
            self.list.addItem(item)
        self.title.setText(f"MAT Files ({self.list.count()})")
        if self.list.count() > 0:
            self.list.setCurrentRow(0)

    def add_file(self, path):
        self.set_files([Path(path)])

    def step_file(self, delta: int):
        """按相对偏移切换文件（用于 PgUp/PgDown 快捷键）。"""
        count = self.list.count()
        if count == 0:
            return
        current = self.list.currentRow()
        target = max(0, min(count - 1, current + delta))
        if target != current:
            self.list.setCurrentRow(target)

    def _on_current_changed(self, current, previous):
        if current is not None:
            self.file_selected.emit(current.data(0x0100))
