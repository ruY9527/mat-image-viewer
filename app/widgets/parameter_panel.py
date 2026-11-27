"""参数控制面板

所有控件修改统一写入 ViewerSettings 并发出 settings_changed 信号。
"""

from PySide6.QtCore import Qt, QTimer, Signal
from PySide6.QtWidgets import (
    QButtonGroup,
    QCheckBox,
    QComboBox,
    QFormLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QRadioButton,
    QScrollArea,
    QSlider,
    QSpinBox,
    QVBoxLayout,
    QWidget,
)

import config
from models.viewer_settings import ViewerSettings


class ParameterPanel(QScrollArea):
    settings_changed = Signal()

    def __init__(self, settings: ViewerSettings, parent=None):
        super().__init__(parent)
        self.settings = settings
        self._channels = 1
        self._updating = False
        self._band_timer = QTimer(self)
        self._band_timer.setSingleShot(True)
        self._band_timer.setInterval(config.BAND_RENDER_DEBOUNCE_MS)
        self._band_timer.timeout.connect(self._flush_band_change)

        container = QWidget()
        layout = QVBoxLayout(container)
        layout.setAlignment(Qt.AlignmentFlag.AlignTop)

        layout.addWidget(self._build_dimension_group())
        layout.addWidget(self._build_display_mode_group())
        layout.addWidget(self._build_band_group())
        layout.addWidget(self._build_rgb_group())
        layout.addWidget(self._build_normalize_group())
        layout.addWidget(self._build_colormap_group())
        layout.addWidget(self._build_resize_group())

        self.setWidget(container)
        self.setWidgetResizable(True)

        self._load_settings()
        self._update_mode_enabled()

    # ==========================================================
    # UI 构建
    # ==========================================================

    def _build_dimension_group(self) -> QGroupBox:
        group = QGroupBox("Dimension Order")
        box = QHBoxLayout(group)
        self.dim_buttons = {}
        self.dim_group = QButtonGroup(self)
        for mode in config.DIMENSION_MODES:
            rb = QRadioButton(mode)
            self.dim_buttons[mode] = rb
            self.dim_group.addButton(rb)
            box.addWidget(rb)
            rb.toggled.connect(self._on_changed)
        return group

    def _build_display_mode_group(self) -> QGroupBox:
        group = QGroupBox("Display Mode")
        box = QHBoxLayout(group)
        self.rb_single = QRadioButton("Single Band")
        self.rb_rgb = QRadioButton("RGB Composite")
        self.mode_group = QButtonGroup(self)
        self.mode_group.addButton(self.rb_single)
        self.mode_group.addButton(self.rb_rgb)
        box.addWidget(self.rb_single)
        box.addWidget(self.rb_rgb)
        self.rb_single.toggled.connect(self._on_mode_changed)
        return group

    def _build_band_group(self) -> QGroupBox:
        self.band_group = QGroupBox("Band")
        form = QFormLayout(self.band_group)
        row = QHBoxLayout()
        self.band_slider = QSlider(Qt.Orientation.Horizontal)
        self.band_spin = QSpinBox()
        self.band_slider.setRange(0, 0)
        self.band_spin.setRange(0, 0)
        row.addWidget(self.band_slider)
        row.addWidget(self.band_spin)
        form.addRow(row)
        self.band_label = QLabel("Band 0 / 0")
        form.addRow(self.band_label)

        self.band_slider.valueChanged.connect(self.band_spin.setValue)
        self.band_spin.valueChanged.connect(self.band_slider.setValue)
        self.band_slider.valueChanged.connect(self._on_band_changed)
        return self.band_group

    def _build_rgb_group(self) -> QGroupBox:
        self.rgb_group = QGroupBox("RGB Composite")
        form = QFormLayout(self.rgb_group)
        self.spin_r = QSpinBox()
        self.spin_g = QSpinBox()
        self.spin_b = QSpinBox()
        for spin in (self.spin_r, self.spin_g, self.spin_b):
            spin.setRange(0, 0)
            spin.valueChanged.connect(self._on_changed)
        form.addRow("R Band", self.spin_r)
        form.addRow("G Band", self.spin_g)
        form.addRow("B Band", self.spin_b)
        return self.rgb_group

    def _build_normalize_group(self) -> QGroupBox:
        group = QGroupBox("Normalization")
        form = QFormLayout(group)
        self.combo_norm_mode = QComboBox()
        self.combo_norm_mode.addItems(config.NORMALIZE_MODES)
        self.combo_norm_mode.setToolTip("NONE 关闭归一化；RGB 模式下逐通道独立处理")
        self.combo_norm_mode.currentTextChanged.connect(self._on_changed)
        form.addRow("Mode", self.combo_norm_mode)
        return group

    def _build_colormap_group(self) -> QGroupBox:
        group = QGroupBox("Colormap")
        box = QHBoxLayout(group)
        self.combo_colormap = QComboBox()
        self.combo_colormap.addItems(config.COLORMAPS)
        self.combo_colormap.currentTextChanged.connect(self._on_changed)
        box.addWidget(self.combo_colormap)
        return group

    def _build_resize_group(self) -> QGroupBox:
        group = QGroupBox("Resize")
        form = QFormLayout(group)
        self.chk_resize = QCheckBox("Enable")
        self.chk_resize.toggled.connect(self._on_changed)
        self.spin_width = QSpinBox()
        self.spin_height = QSpinBox()
        for spin in (self.spin_width, self.spin_height):
            spin.setRange(1, 16384)
            spin.valueChanged.connect(self._on_changed)
        self.combo_interp = QComboBox()
        self.combo_interp.addItems(config.INTERPOLATIONS)
        self.combo_interp.currentTextChanged.connect(self._on_changed)
        form.addRow(self.chk_resize)
        form.addRow("Width", self.spin_width)
        form.addRow("Height", self.spin_height)
        form.addRow("Interpolation", self.combo_interp)
        return group

    # ==========================================================
    # 设置同步
    # ==========================================================

    def _load_settings(self):
        """ViewerSettings → 控件"""
        self._updating = True
        try:
            s = self.settings
            self.dim_buttons[s.dimension_mode].setChecked(True)
            if s.display_mode == "RGB":
                self.rb_rgb.setChecked(True)
            else:
                self.rb_single.setChecked(True)
            self.band_slider.setValue(s.band_index)
            self.spin_r.setValue(s.red_band)
            self.spin_g.setValue(s.green_band)
            self.spin_b.setValue(s.blue_band)
            self.combo_norm_mode.setCurrentText(
                s.normalize_mode if s.normalize else "NONE"
            )
            self.combo_colormap.setCurrentText(s.colormap)
            self.chk_resize.setChecked(s.auto_resize)
            self.spin_width.setValue(s.output_width)
            self.spin_height.setValue(s.output_height)
            self.combo_interp.setCurrentText(s.interpolation)
        finally:
            self._updating = False

    def _write_settings(self):
        """控件 → ViewerSettings"""
        s = self.settings
        for mode, rb in self.dim_buttons.items():
            if rb.isChecked():
                s.dimension_mode = mode
                break
        s.display_mode = "RGB" if self.rb_rgb.isChecked() else "SINGLE_BAND"
        s.band_index = self.band_slider.value()
        s.red_band = self.spin_r.value()
        s.green_band = self.spin_g.value()
        s.blue_band = self.spin_b.value()
        s.normalize_mode = self.combo_norm_mode.currentText()
        s.normalize = s.normalize_mode != "NONE"
        s.colormap = self.combo_colormap.currentText()
        s.auto_resize = self.chk_resize.isChecked()
        s.output_width = self.spin_width.value()
        s.output_height = self.spin_height.value()
        s.interpolation = self.combo_interp.currentText()

    # ==========================================================
    # 波段数量联动
    # ==========================================================

    def set_channel_count(self, channels: int):
        """切换变量后更新范围、采用默认波段，并触发一次渲染。"""
        self.update_channel_count(channels, reset_band=True)
        self._on_changed()

    def update_channel_count(self, channels: int, reset_band: bool = False):
        """同步维度模式对应的波段范围，不递归发出设置变更信号。

        维度切换时保留并 clamp 当前波段；新变量可选择恢复默认波段。
        """
        self._band_timer.stop()
        self._channels = max(1, channels)
        max_band = self._channels - 1

        self._updating = True
        try:
            self.band_slider.setRange(0, max_band)
            self.band_spin.setRange(0, max_band)
            for spin in (self.spin_r, self.spin_g, self.spin_b):
                spin.setRange(0, max_band)

            if reset_band:
                band = self._channels // 2 if config.AUTO_BAND else config.BAND_INDEX
                self.band_slider.setValue(min(band, max_band))
                self.spin_r.setValue(min(config.RED_BAND, max_band))
                self.spin_g.setValue(min(config.GREEN_BAND, max_band))
                self.spin_b.setValue(min(config.BLUE_BAND, max_band))
            else:
                self.band_slider.setValue(min(self.band_slider.value(), max_band))
                for spin in (self.spin_r, self.spin_g, self.spin_b):
                    spin.setValue(min(spin.value(), max_band))
            self._update_mode_enabled()
        finally:
            self._updating = False

        self._write_settings()
        self._update_band_label()

    def has_enough_channels_for_rgb(self) -> bool:
        return self._channels >= 3

    # ==========================================================
    # 信号处理
    # ==========================================================

    def _on_mode_changed(self):
        self._update_mode_enabled()
        self._on_changed()

    def _on_band_changed(self):
        if self._updating:
            return
        self._update_band_label()
        self._write_settings()
        # 拖动期间仅更新控件，停止拖动后再请求一次重渲染
        self._band_timer.start()

    def _flush_band_change(self):
        if not self._updating:
            self._write_settings()
            self.settings_changed.emit()

    def _on_changed(self, *args):
        if self._updating:
            return
        self._band_timer.stop()
        self._write_settings()
        self.settings_changed.emit()

    def _update_mode_enabled(self):
        rgb_ok = self.has_enough_channels_for_rgb()
        self.rb_rgb.setEnabled(rgb_ok)
        if not rgb_ok and self.rb_rgb.isChecked():
            self.rb_single.setChecked(True)
        is_rgb = self.rb_rgb.isChecked()
        self.band_group.setEnabled(not is_rgb)
        self.rgb_group.setEnabled(is_rgb)

    def _update_band_label(self):
        self.band_label.setText(f"Band {self.band_slider.value()} / {self._channels - 1}")
