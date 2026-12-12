"""MAT 变量树面板"""

from PySide6.QtCore import Qt, Signal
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
        """展示 MatFile 中的变量列表；含 ``/`` 的变量按层级分组显示。"""
        self.tree.clear()
        nodes: dict[str, QTreeWidgetItem] = {}
        first_image = None

        for info in MatParser.summarize(mat_file):
            full_name = info["name"]
            parts = full_name.split("/")
            parent = None
            prefix = ""
            for part in parts[:-1]:
                prefix = f"{prefix}/{part}" if prefix else part
                if prefix not in nodes:
                    node = QTreeWidgetItem([part, ""])
                    node.setFlags(node.flags() & ~Qt.ItemFlag.ItemIsSelectable)
                    if parent is None:
                        self.tree.addTopLevelItem(node)
                    else:
                        parent.addChild(node)
                    nodes[prefix] = node
                parent = nodes[prefix]

            shape_text = "×".join(str(s) for s in info["shape"]) or "scalar"
            item = QTreeWidgetItem([parts[-1], shape_text])
            # UserRole 保存完整路径，供 struct 分层节点正确选取变量。
            item.setData(0, Qt.ItemDataRole.UserRole, full_name)
            item.setToolTip(
                0,
                f"Name: {full_name}\n"
                f"Shape: {info['shape']}\n"
                f"dtype: {info['dtype']}\n"
                f"ndim: {info['ndim']}",
            )
            if not info["image_like"]:
                item.setDisabled(True)
                item.setToolTip(0, f"{full_name}\nShape: {info['shape']} (非图像数据)")
            elif first_image is None:
                first_image = item

            if parent is None:
                self.tree.addTopLevelItem(item)
            else:
                parent.addChild(item)

        self.tree.expandAll()
        if first_image is not None:
            self.tree.setCurrentItem(first_image)

    def clear(self):
        self.tree.clear()

    def _on_current_changed(self, current, previous):
        if current is not None and not current.isDisabled():
            name = current.data(0, Qt.ItemDataRole.UserRole) or current.text(0)
            self.variable_selected.emit(name)
