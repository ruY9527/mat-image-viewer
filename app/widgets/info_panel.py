"""图像信息面板

显示当前文件 / 变量 / Shape / 维度布局 / dtype / Band 及统计信息。
"""

from PySide6.QtCore import Qt
from PySide6.QtWidgets import QFormLayout, QLabel, QVBoxLayout, QWidget


class InfoPanel(QWidget):
    def __init__(self, parent=None):
        super().__init__(parent)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(4, 4, 4, 4)
        layout.setAlignment(Qt.AlignmentFlag.AlignTop)

        form = QFormLayout()
        form.setLabelAlignment(Qt.AlignmentFlag.AlignRight)

        self.labels = {}
        for key, text in (
            ("file", "File"),
            ("variable", "Variable"),
            ("shape", "Shape"),
            ("dimension", "Dimension"),
            ("dtype", "dtype"),
            ("band", "Band"),
            ("frame", "Frame"),
            ("min", "Min"),
            ("max", "Max"),
            ("mean", "Mean"),
            ("std", "Std"),
        ):
            label = QLabel("-")
            label.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)
            label.setWordWrap(True)
            self.labels[key] = label
            form.addRow(text, label)

        layout.addLayout(form)

    def update_info(self, info: dict):
        """info 键与 labels 对应，缺省字段保持不变"""
        for key, value in info.items():
            if key in self.labels:
                self.labels[key].setText(str(value))

    def clear(self):
        for label in self.labels.values():
            label.setText("-")
