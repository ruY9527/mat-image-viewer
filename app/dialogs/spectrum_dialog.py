"""光谱曲线对话框

右键点击 HSI 图像像素时弹出，显示该像素的波段光谱曲线。
"""

import numpy as np
from matplotlib.backends.backend_qtagg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PySide6.QtWidgets import QDialog, QVBoxLayout


class SpectrumDialog(QDialog):
    def __init__(self, spectrum: np.ndarray, x: int, y: int, parent=None):
        super().__init__(parent)
        self.setWindowTitle(f"Spectrum @ (x={x}, y={y})")
        self.resize(520, 360)

        figure = Figure(figsize=(5, 3.5), dpi=100)
        canvas = FigureCanvasQTAgg(figure)
        ax = figure.add_subplot(111)
        ax.plot(np.arange(len(spectrum)), spectrum, marker="o", markersize=3)
        ax.set_xlabel("Band")
        ax.set_ylabel("Intensity")
        ax.set_title(f"Pixel Spectrum  (x={x}, y={y})")
        ax.grid(True, alpha=0.3)
        figure.tight_layout()

        layout = QVBoxLayout(self)
        layout.addWidget(canvas)
