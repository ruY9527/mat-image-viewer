"""MAT 变量树面板"""

from PySide6.QtCore import Signal
from PySide6.QtWidgets import QTreeWidget, QTreeWidgetItem, QVBoxLayout, QWidget

from core.mat_parser import MatParser
from models.mat_file import MatFile


class VariablePanel(QWidget):
    variable_selected = Signal(str)  # 变量名

    def __init__(self, parent=None):
        super().__init__(parent)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(4, 4, 4, 4)

        self.tree = QTreeWidget()
        self.tree.setHeaderLabels(["Variable", "Shape"])
        self.tree.setColumnWidth(0, 140)
        layout.addWidget(self.tree)

        self.tree.currentItemChanged.connect(self._on_current_changed)

    def set_mat_file(self, mat_file: MatFile):
        """展示 MatFile 中的变量列表"""
        self.tree.clear()
        summary = MatParser.summarize(mat_file)
        for info in summary:
            shape_text = "×".join(str(s) for s in info["shape"]) or "scalar"
            item = QTreeWidgetItem([info["name"], shape_text])
            item.setToolTip(
                0,
                f"Shape: {info['shape']}\n"
                f"dtype: {info['dtype']}\n"
                f"ndim: {info['ndim']}",
            )
            if not info["image_like"]:
                item.setDisabled(True)
                item.setToolTip(0, f"Shape: {info['shape']} (非图像数据)")
            self.tree.addTopLevelItem(item)

        first_image = next(
            (
                self.tree.topLevelItem(index)
                for index in range(self.tree.topLevelItemCount())
                if not self.tree.topLevelItem(index).isDisabled()
            ),
            None,
        )
        if first_image is not None:
            self.tree.setCurrentItem(first_image)

    def clear(self):
        self.tree.clear()

    def _on_current_changed(self, current, previous):
        if current is not None and not current.isDisabled():
            self.variable_selected.emit(current.text(0))
