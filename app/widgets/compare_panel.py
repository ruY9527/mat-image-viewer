"""双图对比控制面板：选择 B 图、模式、选项与科研指标表格。"""

from pathlib import Path

from PySide6.QtCore import Qt, Signal
from PySide6.QtGui import QGuiApplication
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDoubleSpinBox,
    QFormLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

import config
from models.viewer_settings import ViewerSettings


class ComparePanel(QWidget):
    source_selected = Signal(str, str)   # (文件路径, 变量名)
    mode_changed = Signal(str)
    options_changed = Signal()
    swap_requested = Signal()

    def __init__(self, settings: ViewerSettings, parent=None):
        super().__init__(parent)
        self.settings = settings
        self._files: list[Path] = []

        layout = QVBoxLayout(self)
        layout.setContentsMargins(4, 4, 4, 4)

        source = QGroupBox("对比源")
        source_form = QFormLayout(source)
        self.combo_file = QComboBox()
        self.combo_file.currentIndexChanged.connect(self._on_file_changed)
        self.combo_variable = QComboBox()
        self.combo_variable.currentTextChanged.connect(self._on_variable_changed)
        source_form.addRow("B 文件", self.combo_file)
        source_form.addRow("B 变量", self.combo_variable)
        self.btn_swap = QPushButton("交换 A / B")
        self.btn_swap.clicked.connect(self.swap_requested.emit)
        source_form.addRow(self.btn_swap)
        layout.addWidget(source)

        mode = QGroupBox("视图模式")
        mode_box = QHBoxLayout(mode)
        self.combo_mode = QComboBox()
        self.combo_mode.addItems(config.COMPARE_MODES)
        self.combo_mode.setCurrentText(settings.compare_mode)
        self.combo_mode.currentTextChanged.connect(self._on_mode_changed)
        mode_box.addWidget(self.combo_mode)
        layout.addWidget(mode)

        options = QGroupBox("选项")
        form = QFormLayout(options)
        self.chk_shared = QCheckBox("统一色阶（以 A 为基准）")
        self.chk_shared.setChecked(settings.compare_shared_scale)
        self.chk_shared.toggled.connect(self._on_options)
        form.addRow(self.chk_shared)

        self.edit_range = QLineEdit(
            "AUTO" if settings.compare_data_range is None
            else str(settings.compare_data_range)
        )
        self.edit_range.editingFinished.connect(self._on_options)
        form.addRow("Data Range", self.edit_range)

        self.spin_ergas = QDoubleSpinBox()
        self.spin_ergas.setRange(0.1, 1000.0)
        self.spin_ergas.setValue(settings.compare_ergas_ratio)
        self.spin_ergas.valueChanged.connect(self._on_options)
        form.addRow("ERGAS Ratio", self.spin_ergas)

        self.spin_gain = QDoubleSpinBox()
        self.spin_gain.setRange(1.0, 20.0)
        self.spin_gain.setValue(settings.compare_diff_gain)
        self.spin_gain.valueChanged.connect(self._on_options)
        form.addRow("误差倍率 (x)", self.spin_gain)
        layout.addWidget(options)

        self.metrics_label = QLabel("选择 B 图后自动计算指标")
        self.metrics_label.setWordWrap(True)
        self.metrics_label.setTextInteractionFlags(
            Qt.TextInteractionFlag.TextSelectableByMouse
        )
        layout.addWidget(self.metrics_label)

        self.btn_copy = QPushButton("复制指标 (Markdown)")
        self.btn_copy.clicked.connect(self._copy_metrics)
        layout.addWidget(self.btn_copy)

    # ----------------------------------------------------------

    def set_files(self, files: list):
        self._files = [Path(path) for path in files]
        self.combo_file.blockSignals(True)
        self.combo_file.clear()
        for path in self._files:
            self.combo_file.addItem(path.name, str(path))
        self.combo_file.blockSignals(False)
        if self._files:
            self.combo_file.setCurrentIndex(0)

    def set_variables(self, names: list[str], preferred: str | None = None):
        self.combo_variable.blockSignals(True)
        self.combo_variable.clear()
        self.combo_variable.addItems(names)
        self.combo_variable.blockSignals(False)
        if preferred and preferred in names:
            self.combo_variable.setCurrentText(preferred)
        elif names:
            self.combo_variable.setCurrentIndex(0)

    def set_metrics(self, text: str):
        self.metrics_label.setText(text or "选择 B 图后自动计算指标")

    # ----------------------------------------------------------

    def _on_file_changed(self):
        index = self.combo_file.currentIndex()
        if 0 <= index < len(self._files):
            # 文件路径变化后由 MainWindow 填入该文件的可显示变量
            self.source_selected.emit(self.combo_file.itemData(index), "")

    def _on_variable_changed(self, name: str):
        index = self.combo_file.currentIndex()
        if name and 0 <= index < len(self._files):
            self.source_selected.emit(self.combo_file.itemData(index), name)

    def _on_mode_changed(self, mode: str):
        self.settings.compare_mode = mode
        self.mode_changed.emit(mode)

    def _on_options(self):
        self.settings.compare_shared_scale = self.chk_shared.isChecked()
        self.settings.compare_ergas_ratio = self.spin_ergas.value()
        self.settings.compare_diff_gain = self.spin_gain.value()
        raw = self.edit_range.text().strip().upper()
        try:
            value = None if raw in ("", "AUTO") else float(raw)
        except ValueError:
            value = None
        self.settings.compare_data_range = value
        self.options_changed.emit()

    def _copy_metrics(self):
        text = self.metrics_label.text()
        if text and text != "选择 B 图后自动计算指标":
            QGuiApplication.clipboard().setText(text)
