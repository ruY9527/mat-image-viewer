"""桌面版批量导出对话框（基于 QRunnable + QProgressDialog，可取消）。"""

from __future__ import annotations

from pathlib import Path

from PySide6.QtCore import QObject, QRunnable, Qt, QThreadPool, Signal
from PySide6.QtWidgets import (
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFileDialog,
    QFormLayout,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QProgressDialog,
    QPushButton,
    QVBoxLayout,
)

import config
from core.batch_export import BatchExportJob, BatchExportSummary, execute_batch
from core.readers.registry import ReaderRegistry
from models.viewer_settings import ViewerSettings
from PySide6.QtGui import QImage


class _BatchSignals(QObject):
    progress = Signal(int, int, str)
    finished = Signal(object)


class _BatchWorker(QRunnable):
    def __init__(self, jobs, settings: ViewerSettings, insets: list, is_cancelled):
        super().__init__()
        self.jobs = jobs
        self.settings = settings
        self.insets = list(insets)
        self.is_cancelled = is_cancelled
        self.signals = _BatchSignals()

    def run(self):
        def _save_rgb(rgb, output: Path, _result):
            height, width = rgb.shape[:2]
            contiguous = rgb.copy()
            image = QImage(
                contiguous.data,
                width,
                height,
                width * 3,
                QImage.Format.Format_RGB888,
            ).copy()
            if not image.save(str(output)):
                raise IOError(f"无法写入图片：{output}")

        summary = execute_batch(
            self.jobs,
            ReaderRegistry(),
            self.settings,
            self.insets,
            _save_rgb,
            should_cancel=self.is_cancelled,
            progress=lambda done, total, label: self.signals.progress.emit(done, total, label),
        )
        self.signals.finished.emit(summary)


class BatchExportDialog(QDialog):
    def __init__(
        self,
        parent,
        settings: ViewerSettings,
        current_file,
        current_variable,
        file_paths: list[Path],
        channels: int,
        frames: int,
    ):
        super().__init__(parent)
        self.setWindowTitle("批量导出")
        self.resize(460, 280)
        self._settings = settings
        self._current_file = current_file
        self._current_variable = current_variable
        self._file_paths = list(file_paths)
        self._channels = max(1, int(channels))
        self._frames = max(1, int(frames))
        self._cancelled = False
        self._worker: _BatchWorker | None = None
        self._progress: QProgressDialog | None = None

        layout = QVBoxLayout(self)
        form = QFormLayout()

        self.combo_scope = QComboBox()
        self.combo_scope.addItem("当前文件全部可显示变量", "VARS")
        self.combo_scope.addItem("当前列表全部文件（匹配当前变量）", "FILES")
        if self._channels > 1:
            self.combo_scope.addItem(f"当前变量全部波段（{self._channels} 张）", "BANDS")
        if self._frames > 1:
            self.combo_scope.addItem(f"当前变量全部帧（{self._frames} 张）", "FRAMES")
        form.addRow("导出范围", self.combo_scope)

        dir_row = QHBoxLayout()
        default_dir = (
            str(self._current_file.path.parent / "export")
            if self._current_file is not None
            else str(Path(config.DEFAULT_PATH) / "export")
        )
        self.edit_dir = QLineEdit(default_dir)
        btn_browse = QPushButton("浏览…")
        btn_browse.clicked.connect(self._browse_dir)
        dir_row.addWidget(self.edit_dir, stretch=1)
        dir_row.addWidget(btn_browse)
        form.addRow("输出目录", dir_row)

        self.combo_format = QComboBox()
        self.combo_format.addItems(("png", "jpg", "bmp", "tiff"))
        form.addRow("图像格式", self.combo_format)

        self.edit_template = QLineEdit("{file}_{var}_b{band}")
        self.edit_template.setToolTip("可用占位符：{file} {var} {band} {frame} {index}")
        form.addRow("命名模板", self.edit_template)

        layout.addLayout(form)
        hint = QLabel("将复用当前归一化、Gamma、Colormap、Resize 与局部放大框设置。")
        hint.setWordWrap(True)
        layout.addWidget(hint)

        buttons = QDialogButtonBox(
            QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel
        )
        buttons.button(QDialogButtonBox.StandardButton.Ok).setText("开始导出")
        buttons.accepted.connect(self._start_export)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)

    def _browse_dir(self):
        chosen = QFileDialog.getExistingDirectory(self, "选择输出目录", self.edit_dir.text())
        if chosen:
            self.edit_dir.setText(chosen)

    def _build_jobs(self) -> list[BatchExportJob]:
        output_dir = Path(self.edit_dir.text().strip())
        extension = self.combo_format.currentText()
        template = self.edit_template.text().strip() or "{file}_{var}_b{band}"
        scope = self.combo_scope.currentData()
        jobs: list[BatchExportJob] = []

        if scope == "VARS" and self._current_file is not None:
            for var in self._current_file.image_variables():
                jobs.append(BatchExportJob(
                    path=self._current_file.path,
                    variable_name=var.name,
                    output_dir=output_dir,
                    name_template=template,
                    extension=extension,
                ))
        elif scope == "FILES":
            var_name = self._current_variable.name if self._current_variable is not None else None
            for path in self._file_paths:
                jobs.append(BatchExportJob(
                    path=Path(path),
                    variable_name=var_name,
                    output_dir=output_dir,
                    name_template=template,
                    extension=extension,
                ))
        elif scope == "BANDS" and self._current_file is not None and self._current_variable is not None:
            for band in range(self._channels):
                jobs.append(BatchExportJob(
                    path=self._current_file.path,
                    variable_name=self._current_variable.name,
                    output_dir=output_dir,
                    name_template=template,
                    extension=extension,
                    band_index=band,
                    sequence_dimension="Band",
                ))
        elif scope == "FRAMES" and self._current_file is not None and self._current_variable is not None:
            for frame in range(self._frames):
                jobs.append(BatchExportJob(
                    path=self._current_file.path,
                    variable_name=self._current_variable.name,
                    output_dir=output_dir,
                    name_template=template if "{frame}" in template else f"{template}_f{{frame}}",
                    extension=extension,
                    frame_index=frame,
                    sequence_dimension="Frame",
                ))
        return jobs

    def _start_export(self):
        jobs = self._build_jobs()
        if not jobs:
            QMessageBox.information(self, "批量导出", "没有可导出的任务。")
            return
        self._cancelled = False
        self._progress = QProgressDialog("正在批量导出…", "取消", 0, len(jobs), self)
        self._progress.setWindowTitle("批量导出进度")
        self._progress.setWindowModality(Qt.WindowModality.WindowModal)
        self._progress.setMinimumDuration(0)
        self._progress.canceled.connect(self._cancel)

        insets = self._settings.insets if self._settings.insets_enabled else []
        self._worker = _BatchWorker(jobs, self._settings, insets, lambda: self._cancelled)
        self._worker.signals.progress.connect(self._on_progress)
        self._worker.signals.finished.connect(self._on_finished)
        QThreadPool.globalInstance().start(self._worker)

    def _cancel(self):
        self._cancelled = True

    def _on_progress(self, done: int, total: int, label: str):
        if self._progress is not None:
            self._progress.setMaximum(max(1, total))
            self._progress.setValue(min(done, total))
            self._progress.setLabelText(f"正在导出 ({done}/{total})：{label}")

    def _on_finished(self, summary: BatchExportSummary):
        if self._progress is not None:
            self._progress.close()
            self._progress = None
        lines = [
            f"成功：{len(summary.succeeded)}",
            f"跳过：{len(summary.skipped)}",
            f"失败：{len(summary.failed)}",
        ]
        if summary.cancelled:
            lines.append("状态：已取消")
        if summary.failed:
            lines.append("\n失败详情（前 5 条）：")
            lines.extend(summary.failed[:5])
        QMessageBox.information(self, "批量导出完成", "\n".join(lines))
        self.accept()
