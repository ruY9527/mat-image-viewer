"""数据维度判断

支持 AUTO / HWC / CHW 三种模式，将任意二维/三维数组
统一转换为 HWC 布局供后续渲染使用。

AUTO 判断规则:
    三维数组 (a, b, c) 中，通道数通常是较小的那个维度，
    比较首尾两个维度，较小者视为通道维。
"""

import numpy as np


class DimensionError(Exception):
    """无法识别的数据维度"""


class DimensionDetector:
    MODE_AUTO = "AUTO"
    MODE_HWC = "HWC"
    MODE_CHW = "CHW"

    def detect(self, shape: tuple, mode: str = "AUTO") -> str:
        """返回实际布局: "2D" / "HWC" / "CHW" """
        ndim = len(shape)
        if ndim == 2:
            return "2D"
        if ndim != 3:
            raise DimensionError(f"不支持 {ndim} 维数组，仅支持 2D / 3D 图像数据")

        if mode == self.MODE_HWC:
            return "HWC"
        if mode == self.MODE_CHW:
            return "CHW"
        return self._auto_detect(shape)

    @staticmethod
    def _auto_detect(shape: tuple) -> str:
        """AUTO: 比较首尾维度，较小者推测为通道维"""
        first, _, last = shape
        if first < last:
            return "CHW"
        return "HWC"

    def to_hwc(self, data: np.ndarray, mode: str = "AUTO") -> tuple:
        """将数组统一转换为 (H, W, C)。

        返回 (hwc_array, layout)，layout 为实际使用的布局。
        """
        data = np.asarray(data)
        if data.ndim == 1:
            raise DimensionError(f"一维数组无法作为图像显示: shape={data.shape}")
        if data.ndim > 3:
            raise DimensionError(
                f"暂不支持 {data.ndim} 维数组: shape={data.shape}，仅支持 2D / 3D"
            )

        layout = self.detect(data.shape, mode)

        if layout == "2D":
            return data[:, :, np.newaxis], layout
        if layout == "CHW":
            return np.transpose(data, (1, 2, 0)), layout
        return data, layout

    def channel_count(self, shape: tuple, mode: str = "AUTO") -> int:
        layout = self.detect(shape, mode)
        if layout == "2D":
            return 1
        if layout == "CHW":
            return shape[0]
        return shape[2]
