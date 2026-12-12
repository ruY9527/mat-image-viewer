"""非模态多点光谱对比窗口。

右键画布可连续追加采样点，同一张图上叠加多条彩色曲线；
为 P2 的 ROI 光谱与波长轴预留了 series 数据结构。
"""

from pathlib import Path

import numpy as np
from matplotlib.backends.backend_qtagg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDialog,
    QFileDialog,
    QHBoxLayout,
    QPushButton,
    QVBoxLayout,
)

from core.spectrum_analyzer import export_spectra_csv

MAX_POINTS = 12
_COLORS = ("#e6194b", "#3cb44b", "#4363d8", "#f58231", "#911eb4", "#46f0f0",
           "#f032e6", "#bcf60c", "#fabebe", "#008080", "#e6beff", "#9a6324")


class SpectrumDialog(QDialog):
    def __init__(self, parent=None):
        super().__init__(parent)
        self.setModal(False)
        self.setWindowTitle("多点光谱对比")
        self.resize(620, 400)

        self._series: list[dict] = []
        self._wavelengths: np.ndarray | None = None
        self._wavelength_candidates: list[tuple[str, np.ndarray]] = []
        self.chk_wavelength = QCheckBox("物理波长轴")
        self.chk_wavelength.setEnabled(False)
        self.combo_wavelength = QComboBox()
        self.combo_wavelength.setEnabled(False)
        self.combo_wavelength.currentIndexChanged.connect(self._on_wavelength_selected)

        self.figure = Figure(figsize=(6, 4), dpi=100)
        self.canvas = FigureCanvasQTAgg(self.figure)
        self.ax = self.figure.add_subplot(111)

        layout = QVBoxLayout(self)
        layout.addWidget(self.canvas)
        axis_row = QHBoxLayout()
        axis_row.addWidget(self.chk_wavelength)
        axis_row.addWidget(self.combo_wavelength, stretch=1)
        layout.addLayout(axis_row)
        actions = QHBoxLayout()
        self.btn_clear = QPushButton("清空")
        self.btn_clear.clicked.connect(self.clear_points)
        self.btn_csv = QPushButton("CSV")
        self.btn_csv.clicked.connect(self.export_csv)
        self.btn_svg = QPushButton("SVG")
        self.btn_svg.clicked.connect(lambda: self.export_figure("svg"))
        self.btn_png = QPushButton("PNG")
        self.btn_png.clicked.connect(lambda: self.export_figure("png"))
        self.btn_close = QPushButton("关闭")
        self.btn_close.clicked.connect(self.hide)
        for button in (self.btn_clear, self.btn_csv, self.btn_svg, self.btn_png):
            actions.addWidget(button)
        actions.addStretch(1)
        actions.addWidget(self.btn_close)
        layout.addLayout(actions)
        self._redraw()

    # ----------------------------------------------------------
    # 数据管理
    # ----------------------------------------------------------

    @property
    def series(self) -> list[dict]:
        return list(self._series)

    @property
    def markers(self) -> list[tuple[int, int, str, str]]:
        """供 ImageViewer 绘制十字标记：(x, y, label, color)。"""
        return [
            (item["x"], item["y"], item["short"], item["color"])
            for item in self._series
            if item.get("kind", "point") == "point"
        ]

    @property
    def roi_rects(self) -> list[tuple[int, int, int, int, str]]:
        """供 ImageViewer 绘制的矩形（显示坐标）：Resize 开启时不与原图坐标混淆。"""
        return [
            (*(item.get("display_rect") or item["rect"]), item["color"])
            for item in self._series
            if item.get("kind") == "roi"
        ]

    def add_point(self, spectrum: np.ndarray, x: int, y: int) -> bool:
        if len(self._series) >= MAX_POINTS:
            return False
        index = len(self._series) + 1
        self._series.append({
            "label": f"P{index}({x},{y})",
            "short": f"P{index}",
            "x": int(x),
            "y": int(y),
            "spectrum": np.asarray(spectrum, dtype=np.float64),
            "color": _COLORS[(index - 1) % len(_COLORS)],
            "kind": "point",
        })
        self._redraw()
        return True

    def add_roi(
        self, roi: dict, x0: int, y0: int, x1: int, y1: int,
        display_rect: tuple[int, int, int, int] | None = None,
    ) -> bool:
        """追加 ROI 均值曲线及 ±1 std 阴影带。"""
        if len(self._series) >= MAX_POINTS:
            return False
        index = len(self._series) + 1
        width = roi.get("width", abs(int(x1) - int(x0)) + 1)
        height = roi.get("height", abs(int(y1) - int(y0)) + 1)
        self._series.append({
            "label": f"ROI{index}({width}×{height})",
            "short": f"ROI{index}",
            "rect": (int(x0), int(y0), int(x1), int(y1)),
            "display_rect": tuple(int(value) for value in display_rect) if display_rect else None,
            "spectrum": np.asarray(roi["mean"], dtype=np.float64),
            "std": np.asarray(roi["std"], dtype=np.float64),
            "color": _COLORS[(index - 1) % len(_COLORS)],
            "kind": "roi",
        })
        self._redraw()
        return True

    def remove_point(self, index: int):
        if 0 <= index < len(self._series):
            self._series.pop(index)
            self._relabel()
            self._redraw()

    def clear_points(self):
        self._series.clear()
        self._redraw()

    def set_wavelengths(self, values):
        self._wavelengths = (
            np.asarray(values, dtype=np.float64) if values is not None else None
        )
        self.chk_wavelength.setChecked(self._wavelengths is not None)
        self._redraw()

    def set_wavelength_candidates(self, candidates):
        """自动识别的波长向量；多候选时可在下拉框手动指定。"""
        self._wavelength_candidates = list(candidates)
        self.combo_wavelength.blockSignals(True)
        self.combo_wavelength.clear()
        self.combo_wavelength.addItem("波段索引")
        for name, _values in self._wavelength_candidates:
            self.combo_wavelength.addItem(name)
        self.combo_wavelength.setCurrentIndex(1 if candidates else 0)
        self.combo_wavelength.blockSignals(False)
        has_candidates = bool(candidates)
        self.combo_wavelength.setEnabled(has_candidates)
        self.chk_wavelength.setEnabled(has_candidates)
        self._on_wavelength_selected(self.combo_wavelength.currentIndex())

    def _on_wavelength_selected(self, index: int):
        if index <= 0 or index > len(self._wavelength_candidates):
            self._wavelengths = None
            self.chk_wavelength.setChecked(False)
        else:
            self._wavelengths = np.asarray(
                self._wavelength_candidates[index - 1][1], dtype=np.float64
            )
            self.chk_wavelength.setChecked(True)
        self._redraw()

    def _relabel(self):
        for index, item in enumerate(self._series, start=1):
            color = _COLORS[(index - 1) % len(_COLORS)]
            item["short"] = f"P{index}" if item.get("kind", "point") == "point" else f"ROI{index}"
            if item.get("kind") == "roi":
                width = item.get("rect") and abs(item["rect"][2] - item["rect"][0]) + 1
                height = item.get("rect") and abs(item["rect"][3] - item["rect"][1]) + 1
                item["label"] = f"ROI{index}({width}×{height})"
            else:
                item["label"] = f"P{index}({item['x']},{item['y']})"
            item["color"] = color

    # ----------------------------------------------------------

    def _redraw(self):
        self.ax.clear()
        wavelengths = (
            self._wavelengths
            if self.chk_wavelength.isChecked() and self._wavelengths is not None
            else None
        )
        for item in self._series:
            spectrum = item["spectrum"]
            axis = (
                wavelengths
                if wavelengths is not None and len(wavelengths) == len(spectrum)
                else np.arange(len(spectrum))
            )
            finite = np.isfinite(axis) & np.isfinite(spectrum)
            self.ax.plot(
                axis[finite], spectrum[finite],
                marker="o", markersize=3, color=item["color"], label=item["label"],
            )
            if item.get("std") is not None:
                std = np.asarray(item["std"], dtype=np.float64)
                band = finite & np.isfinite(std)
                self.ax.fill_between(
                    axis[band], spectrum[band] - std[band], spectrum[band] + std[band],
                    color=item["color"], alpha=0.2,
                )
        self.ax.set_xlabel("Wavelength" if wavelengths is not None else "Band Index")
        self.ax.set_ylabel("Intensity")
        self.ax.set_title(f"Multi-point Spectrum ({len(self._series)}/{MAX_POINTS})")
        if self._series:
            self.ax.legend(fontsize=8)
        self.ax.grid(True, alpha=0.3)
        self.figure.tight_layout()
        self.canvas.draw_idle()

    # ----------------------------------------------------------
    # 导出
    # ----------------------------------------------------------

    def export_csv(self):
        path, _ = QFileDialog.getSaveFileName(
            self, "导出光谱 CSV", "spectra.csv", "CSV (*.csv)"
        )
        if not path:
            return
        series_list = [
            {
                "label": item["label"],
                "mean": item["spectrum"],
                "std": item.get("std"),
            }
            for item in self._series
        ]
        wavelengths = (
            self._wavelengths
            if self.chk_wavelength.isChecked() and self._wavelengths is not None
            else None
        )
        export_spectra_csv(Path(path), series_list, wavelengths)

    def export_figure(self, fmt: str):
        path, _ = QFileDialog.getSaveFileName(
            self, f"导出光谱 {fmt.upper()}", f"spectra.{fmt}",
            f"{fmt.upper()} (*.{fmt})",
        )
        if not path:
            return
        self.figure.savefig(path, format=fmt, dpi=300, bbox_inches="tight")
