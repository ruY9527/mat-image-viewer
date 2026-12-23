"""桌面版 GIF 动图导出对话框（3D 波段 / 4D 帧序列，复用 utils.gif_encoder）。"""

from __future__ import annotations

import copy
from pathlib import Path

import cv2
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFileDialog,
    QFormLayout,
    QHBoxLayout,
    QLineEdit,
    QMessageBox,
    QPushButton,
    QSpinBox,
    QVBoxLayout,
)

import config
from core.batch_export import result_rgb
from core.image_processor import ImageProcessor
from models.viewer_settings import ViewerSettings
from utils.gif_encoder import draw_watermark, save_gif


class GifExportDialog(QDialog):
    def __init__(
        self,
        parent,
        settings: ViewerSettings,
        mat_file,
        variable,
        channels: int,
        frames: int,
    ):
        super().__init__(parent)
        self.setWindowTitle("导出 GIF 动图")
        self.resize(420, 260)
        self._settings = settings
        self._mat_file = mat_file
        self._variable = variable
        self._channels = max(1, int(channels))
        self._frames = max(1, int(frames))

        layout = QVBoxLayout(self)
        form = QFormLayout()

        self.combo_dim = QComboBox()
        if self._channels > 1:
            self.combo_dim.addItem("波段 (Band)", "Band")
        if self._frames > 1:
            self.combo_dim.addItem("帧 (Frame)", "Frame")
        self.combo_dim.currentIndexChanged.connect(self._update_range_limits)
        form.addRow("动画维度", self.combo_dim)

        self.spin_start = QSpinBox()
        self.spin_end = QSpinBox()
        self.spin_step = QSpinBox()
        self.spin_step.setRange(1, 50)
        self.spin_step.setValue(1)
        range_row = QHBoxLayout()
        range_row.addWidget(self.spin_start)
        range_row.addWidget(self.spin_end)
        range_row.addWidget(self.spin_step)
        form.addRow("起 / 止 / 步长", range_row)

        self.spin_fps = QSpinBox()
        self.spin_fps.setRange(2, 20)
        self.spin_fps.setValue(8)
        form.addRow("帧率 (FPS)", self.spin_fps)

        self.spin_max_edge = QSpinBox()
        self.spin_max_edge.setRange(64, 2048)
        self.spin_max_edge.setSingleStep(64)
        self.spin_max_edge.setValue(512)
        form.addRow("最大边长 (px)", self.spin_max_edge)

        self.chk_watermark = QCheckBox("叠加角标水印（Band/Frame 序号）")
        self.chk_watermark.setChecked(True)
        form.addRow(self.chk_watermark)

        path_row = QHBoxLayout()
        stem = f"{mat_file.path.stem}_{variable.name.replace('/', '_')}"
        default_path = str(mat_file.path.parent / f"{stem}.gif")
        self.edit_path = QLineEdit(default_path)
        btn_browse = QPushButton("浏览…")
        btn_browse.clicked.connect(self._browse_path)
        path_row.addWidget(self.edit_path, stretch=1)
        path_row.addWidget(btn_browse)
        form.addRow("输出文件", path_row)

        layout.addLayout(form)
        buttons = QDialogButtonBox(
            QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel
        )
        buttons.button(QDialogButtonBox.StandardButton.Ok).setText("生成 GIF")
        buttons.accepted.connect(self._export_gif)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)

        self._update_range_limits()

    def _update_range_limits(self):
        dim = self.combo_dim.currentData()
        total = self._frames if dim == "Frame" else self._channels
        self.spin_start.setRange(0, max(0, total - 1))
        self.spin_end.setRange(0, max(0, total - 1))
        self.spin_start.setValue(0)
        self.spin_end.setValue(max(0, total - 1))
        if total > 60:
            self.spin_step.setValue(max(1, total // 40))

    def _browse_path(self):
        path, _ = QFileDialog.getSaveFileName(
            self,
            "保存 GIF 动图",
            self.edit_path.text() or str(Path(config.DEFAULT_PATH) / "animation.gif"),
            "GIF 动图 (*.gif)",
        )
        if path:
            self.edit_path.setText(path)

    def _export_gif(self):
        dim = self.combo_dim.currentData()
        if dim is None:
            QMessageBox.information(self, "GIF 导出", "当前变量不支持波段或帧动画。")
            return
        start = self.spin_start.value()
        end = self.spin_end.value()
        step = self.spin_step.value()
        if end < start:
            start, end = end, start
        indices = list(range(start, end + 1, step))
        total = self._frames if dim == "Frame" else self._channels
        max_edge = self.spin_max_edge.value()
        insets = self._settings.insets if self._settings.insets_enabled else []
        processor = ImageProcessor()
        rendered_frames = []

        try:
            for index in indices:
                local = copy.deepcopy(self._settings)
                if dim == "Frame":
                    local.frame_index = index
                else:
                    local.band_index = index
                    local.display_mode = "SINGLE_BAND"
                result = processor.render(self._variable.data, local)
                rgb = result_rgb(result, local, insets)
                h, w = rgb.shape[:2]
                edge = max(h, w)
                if edge > max_edge:
                    scale = max_edge / edge
                    rgb = cv2.resize(
                        rgb,
                        (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                        interpolation=cv2.INTER_AREA,
                    )
                if self.chk_watermark.isChecked():
                    label = f"FRAME {index + 1}/{total}" if dim == "Frame" else f"BAND {index + 1}/{total}"
                    rgb = draw_watermark(rgb, label)
                rendered_frames.append(rgb)
            output = save_gif(self.edit_path.text().strip(), rendered_frames, fps=self.spin_fps.value())
        except Exception as exc:
            QMessageBox.critical(self, "GIF 导出失败", str(exc))
            return

        QMessageBox.information(self, "GIF 导出完成", f"已保存 {len(rendered_frames)} 帧到：\n{output}")
        self.accept()
