"""参数控制面板

所有控件修改统一写入 ViewerSettings 并发出 settings_changed 信号。
"""

from PySide6.QtCore import Qt, QTimer, Signal
from PySide6.QtWidgets import (
    QButtonGroup,
    QCheckBox,
    QComboBox,
    QDoubleSpinBox,
    QFormLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QRadioButton,
    QScrollArea,
    QSlider,
    QSpinBox,
    QVBoxLayout,
    QWidget,
)

import config
from app.widgets.histogram_widget import HistogramWidget
from core.rgb_composer import RGBComposer
from models.viewer_settings import ViewerSettings


class ParameterPanel(QScrollArea):
    settings_changed = Signal()
    cine_toggled = Signal(bool)
    cine_fps_changed = Signal(int)
    cine_loop_changed = Signal(bool)
    auto_range_requested = Signal()

    def __init__(self, settings: ViewerSettings, parent=None):
        super().__init__(parent)
        self.settings = settings
        self._channels = 1
        self._frames = 1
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
        layout.addWidget(self._build_frame_group())
        layout.addWidget(self._build_rgb_group())
        layout.addWidget(self._build_normalize_group())
        layout.addWidget(self._build_enhance_group())
        layout.addWidget(self._build_histogram_group())
        layout.addWidget(self._build_complex_group())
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

        cine_row = QHBoxLayout()
        self.btn_cine = QPushButton("▶ 播放")
        self.btn_cine.setCheckable(True)
        self.btn_cine.toggled.connect(self._on_cine_toggled)
        self.combo_cine_dimension = QComboBox()
        self.combo_cine_dimension.addItems(("Band", "Frame"))
        self.combo_cine_dimension.setToolTip("选择 Cine 轮播维度：波段或 4D 帧")
        self.combo_fps = QComboBox()
        self.combo_fps.addItems(str(fps) for fps in config.CINE_FPS_OPTIONS)
        self.combo_fps.setCurrentText(str(config.CINE_DEFAULT_FPS))
        self.combo_fps.currentTextChanged.connect(self._on_fps_changed)
        self.chk_loop = QCheckBox("循环")
        self.chk_loop.setChecked(True)
        self.chk_loop.toggled.connect(self.cine_loop_changed.emit)
        cine_row.addWidget(self.btn_cine)
        cine_row.addWidget(self.combo_cine_dimension)
        cine_row.addWidget(self.combo_fps)
        cine_row.addWidget(self.chk_loop)
        form.addRow("Cine", cine_row)

        self.band_slider.valueChanged.connect(self.band_spin.setValue)
        self.band_spin.valueChanged.connect(self.band_slider.setValue)
        self.band_slider.valueChanged.connect(self._on_band_changed)
        return self.band_group

    def _build_frame_group(self) -> QGroupBox:
        self.frame_group = QGroupBox("Frame / Batch")
        form = QFormLayout(self.frame_group)
        row = QHBoxLayout()
        self.frame_slider = QSlider(Qt.Orientation.Horizontal)
        self.frame_spin = QSpinBox()
        self.frame_slider.setRange(0, 0)
        self.frame_spin.setRange(0, 0)
        row.addWidget(self.frame_slider)
        row.addWidget(self.frame_spin)
        form.addRow(row)
        self.frame_label = QLabel("Frame 0 / 0")
        form.addRow(self.frame_label)
        self.frame_slider.valueChanged.connect(self.frame_spin.setValue)
        self.frame_spin.valueChanged.connect(self.frame_slider.setValue)
        self.frame_slider.valueChanged.connect(self._on_frame_changed)
        self.frame_group.setVisible(False)
        return self.frame_group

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
        self.combo_rgb_preset = QComboBox()
        self.combo_rgb_preset.addItem("AUTO")
        self.combo_rgb_preset.currentTextChanged.connect(self._on_rgb_preset)
        form.addRow("Preset", self.combo_rgb_preset)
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

    def _build_enhance_group(self) -> QGroupBox:
        group = QGroupBox("增强 / Gamma")
        form = QFormLayout(group)

        self.spin_low = QDoubleSpinBox()
        self.spin_low.setRange(0.0, 100.0)
        self.spin_low.setValue(config.PERCENTILE_LOW)
        self.spin_low.valueChanged.connect(self._on_changed)
        self.spin_high = QDoubleSpinBox()
        self.spin_high.setRange(0.0, 100.0)
        self.spin_high.setValue(config.PERCENTILE_HIGH)
        self.spin_high.valueChanged.connect(self._on_changed)
        form.addRow("Percentile Low", self.spin_low)
        form.addRow("Percentile High", self.spin_high)

        preset_row = QHBoxLayout()
        for low, high in config.PERCENTILE_PRESETS:
            button = QPushButton(f"{low:g}/{high:g}%")
            button.clicked.connect(
                lambda _checked=False, low=low, high=high: self._apply_percentile_preset(low, high)
            )
            preset_row.addWidget(button)
        form.addRow(preset_row)

        self.spin_manual_min = QDoubleSpinBox()
        self.spin_manual_min.setRange(-1e12, 1e12)
        self.spin_manual_min.setDecimals(6)
        self.spin_manual_min.valueChanged.connect(self._on_changed)
        self.spin_manual_max = QDoubleSpinBox()
        self.spin_manual_max.setRange(-1e12, 1e12)
        self.spin_manual_max.setDecimals(6)
        self.spin_manual_max.valueChanged.connect(self._on_changed)
        form.addRow("Manual Min", self.spin_manual_min)
        form.addRow("Manual Max", self.spin_manual_max)

        auto_btn = QPushButton("从当前波段自动填充")
        auto_btn.clicked.connect(self.auto_range_requested.emit)
        form.addRow(auto_btn)

        gamma_row = QHBoxLayout()
        self.slider_gamma = QSlider(Qt.Orientation.Horizontal)
        self.slider_gamma.setRange(4, 60)  # 0.20 ~ 3.00，步长 0.05
        self.slider_gamma.setValue(int(config.GAMMA / config.GAMMA_STEP))
        self.slider_gamma.valueChanged.connect(self._on_gamma_changed)
        self.label_gamma = QLabel("1.00")
        gamma_row.addWidget(self.slider_gamma)
        gamma_row.addWidget(self.label_gamma)
        reset_gamma = QPushButton("重置")
        reset_gamma.clicked.connect(lambda: self.slider_gamma.setValue(20))
        gamma_row.addWidget(reset_gamma)
        form.addRow("Gamma", gamma_row)
        return group

    def _build_histogram_group(self) -> QGroupBox:
        group = QGroupBox("Histogram")
        layout = QVBoxLayout(group)
        self.histogram = HistogramWidget()
        layout.addWidget(self.histogram)
        return group

    def _build_complex_group(self) -> QGroupBox:
        self.complex_group = QGroupBox("Complex Mode")
        form = QFormLayout(self.complex_group)
        self.combo_complex_mode = QComboBox()
        self.combo_complex_mode.addItems(config.COMPLEX_MODES)
        self.combo_complex_mode.setToolTip(
            "仅复数变量生效：MAGNITUDE=|z|，LOG_MAGNITUDE=log1p(|z|)，"
            "PHASE=arg(z)，REAL/IMAG=实部/虚部"
        )
        self.combo_complex_mode.currentTextChanged.connect(self._on_changed)
        form.addRow("Projection", self.combo_complex_mode)
        self.complex_group.setVisible(False)
        return self.complex_group

    def _build_colormap_group(self) -> QGroupBox:
        group = QGroupBox("Colormap")
        box = QHBoxLayout(group)
        self.combo_colormap = QComboBox()
        self.combo_colormap.addItems(config.COLORMAPS)
        self.combo_colormap.currentTextChanged.connect(self._on_changed)
        box.addWidget(self.combo_colormap)
        self.chk_colorbar = QCheckBox("Colorbar")
        self.chk_colorbar.setChecked(self.settings.show_colorbar)
        self.chk_colorbar.toggled.connect(self._on_changed)
        box.addWidget(self.chk_colorbar)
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
            self.frame_slider.setValue(s.frame_index)
            self.spin_r.setValue(s.red_band)
            self.spin_g.setValue(s.green_band)
            self.spin_b.setValue(s.blue_band)
            self.combo_norm_mode.setCurrentText(
                s.normalize_mode if s.normalize else "NONE"
            )
            self.combo_complex_mode.setCurrentText(s.complex_mode)
            self.spin_low.setValue(s.percentile_low)
            self.spin_high.setValue(s.percentile_high)
            if s.manual_min is not None:
                self.spin_manual_min.setValue(s.manual_min)
            if s.manual_max is not None:
                self.spin_manual_max.setValue(s.manual_max)
            self.slider_gamma.setValue(
                int(round(s.gamma / config.GAMMA_STEP))
            )
            self.label_gamma.setText(f"{s.gamma:.2f}")
            self.combo_colormap.setCurrentText(s.colormap)
            self.chk_colorbar.setChecked(s.show_colorbar)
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
        s.frame_index = self.frame_slider.value()
        s.red_band = self.spin_r.value()
        s.green_band = self.spin_g.value()
        s.blue_band = self.spin_b.value()
        s.normalize_mode = self.combo_norm_mode.currentText()
        s.normalize = s.normalize_mode != "NONE"
        s.percentile_low = self.spin_low.value()
        s.percentile_high = self.spin_high.value()
        s.manual_min = self.spin_manual_min.value()
        s.manual_max = self.spin_manual_max.value()
        s.gamma = self.slider_gamma.value() * config.GAMMA_STEP
        s.complex_mode = self.combo_complex_mode.currentText()
        s.colormap = self.combo_colormap.currentText()
        s.show_colorbar = self.chk_colorbar.isChecked()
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
            current_preset = self.combo_rgb_preset.currentText()
            available = RGBComposer.rgb_presets(self._channels)
            self.combo_rgb_preset.blockSignals(True)
            self.combo_rgb_preset.clear()
            self.combo_rgb_preset.addItems(list(available))
            if current_preset in available:
                self.combo_rgb_preset.setCurrentText(current_preset)
            self.combo_rgb_preset.blockSignals(False)
        finally:
            self._updating = False

        self._write_settings()
        self._update_band_label()

    def has_enough_channels_for_rgb(self) -> bool:
        return self._channels >= 3

    def update_frame_count(self, frames: int, reset_frame: bool = False):
        """同步 4D 帧范围；仅多帧数据可见，不发出递归渲染信号。"""
        self._frames = max(1, int(frames))
        maximum = self._frames - 1
        self._updating = True
        try:
            self.frame_slider.setRange(0, maximum)
            self.frame_spin.setRange(0, maximum)
            value = 0 if reset_frame else min(self.settings.frame_index, maximum)
            self.frame_slider.setValue(max(0, value))
        finally:
            self._updating = False
        self._write_settings()
        self._update_frame_label()
        self.frame_group.setVisible(self._frames > 1)

    def set_frame_count(self, frames: int):
        self.update_frame_count(frames, reset_frame=True)
        self._on_changed()

    def set_frame(self, value: int):
        """立即设置当前帧（快捷键与 Cine 使用）。"""
        value = max(self.frame_slider.minimum(), min(self.frame_slider.maximum(), value))
        if value == self.frame_slider.value():
            return
        self.frame_slider.setValue(value)
        self._write_settings()
        self.settings_changed.emit()

    def step_frame(self, delta: int) -> bool:
        if self.frame_slider.maximum() <= 0:
            return False
        previous = self.frame_slider.value()
        self.set_frame(previous + delta)
        return self.frame_slider.value() != previous

    def set_band(self, value: int):
        """立即设置并兑现波段变化（Cine 轮播使用，绕过拖动防抖）。"""
        if not (self.band_slider.minimum() <= value <= self.band_slider.maximum()):
            return
        if value == self.band_slider.value():
            return
        self.band_slider.setValue(value)
        self._flush_band_change()

    def set_complex_enabled(self, enabled: bool):
        """仅在复数变量下显示复数投影控件。"""
        self.complex_group.setVisible(bool(enabled))

    def step_band(self, delta: int):
        """快捷键步进波段；返回是否实际改变了波段。"""
        if self.rb_rgb.isChecked() or self.band_slider.maximum() <= 0:
            return False
        new_value = max(
            self.band_slider.minimum(),
            min(self.band_slider.maximum(), self.band_slider.value() + delta),
        )
        if new_value == self.band_slider.value():
            return False
        self.band_slider.setValue(new_value)
        # 立即兑现快捷键操作，避免等待防抖定时器造成“按键无响应”。
        self._flush_band_change()
        return True

    def sync_from_settings(self):
        """ViewerSettings → 控件；QSettings 恢复偏好后调用。"""
        self._load_settings()

    def set_histogram(self, histogram: dict | None, display_range=None):
        self.histogram.set_histogram(histogram, display_range)

    def set_manual_range(self, lo: float, hi: float):
        """自动填充手动拉伸区间（当前波段观测值）。"""
        self._updating = True
        try:
            self.spin_manual_min.setValue(float(lo))
            self.spin_manual_max.setValue(float(hi))
        finally:
            self._updating = False
        self._on_changed()

    def set_colormap(self, name: str):
        """供 QSettings 恢复显示偏好，不触发重复渲染。"""
        self._updating = True
        try:
            self.combo_colormap.setCurrentText(name)
        finally:
            self._updating = False

    def set_normalize_mode(self, mode: str):
        self._updating = True
        try:
            if mode in config.NORMALIZE_MODES:
                self.combo_norm_mode.setCurrentText(mode)
        finally:
            self._updating = False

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

    def _on_frame_changed(self):
        if self._updating:
            return
        self._update_frame_label()
        self._write_settings()
        self.settings_changed.emit()

    def _apply_percentile_preset(self, low: float, high: float):
        self._updating = True
        try:
            self.spin_low.setValue(low)
            self.spin_high.setValue(high)
        finally:
            self._updating = False
        self._on_changed()

    def _on_gamma_changed(self, value: int):
        gamma = value * config.GAMMA_STEP
        self.label_gamma.setText(f"{gamma:.2f}")
        self._on_changed()

    def _on_rgb_preset(self, name: str):
        if name == "AUTO" or self._updating:
            return
        presets = RGBComposer.rgb_presets(self._channels)
        bands = presets.get(name)
        if bands is None:
            return
        self._updating = True
        try:
            self.spin_r.setValue(bands[0])
            self.spin_g.setValue(bands[1])
            self.spin_b.setValue(bands[2])
        finally:
            self._updating = False
        self._on_changed()

    def _on_cine_toggled(self, active: bool):
        self.btn_cine.setText("⏸ 暂停" if active else "▶ 播放")
        self.cine_toggled.emit(active)

    def _on_fps_changed(self, text: str):
        try:
            self.cine_fps_changed.emit(int(text))
        except ValueError:
            pass

    def stop_cine(self):
        """外部切换文件/变量时重置播放按钮状态。"""
        self.btn_cine.setChecked(False)

    @property
    def cine_fps(self) -> int:
        try:
            return int(self.combo_fps.currentText())
        except ValueError:
            return config.CINE_DEFAULT_FPS

    @property
    def cine_loop(self) -> bool:
        return self.chk_loop.isChecked()

    @property
    def cine_dimension(self) -> str:
        return self.combo_cine_dimension.currentText()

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
        if is_rgb and self.btn_cine.isChecked():
            self.stop_cine()

    def _update_band_label(self):
        self.band_label.setText(f"Band {self.band_slider.value()} / {self._channels - 1}")

    def _update_frame_label(self):
        self.frame_label.setText(f"Frame {self.frame_slider.value()} / {self._frames - 1}")
