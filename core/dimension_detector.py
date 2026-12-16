"""数据维度判断与零拷贝 HWC 视图。

支持 AUTO / HWC / CHW 三种用户模式；4D 数据在 HWC/CHW 模式下
分别解释为 NHWC/NCHW。调用方先 squeeze，因此单帧 4D 会自然退化为 3D。
"""

import numpy as np


class DimensionError(Exception):
    """无法识别的数据维度"""


class DimensionDetector:
    MODE_AUTO = "AUTO"
    MODE_HWC = "HWC"
    MODE_CHW = "CHW"

    def detect(self, shape: tuple, mode: str = "AUTO") -> str:
        """返回实际布局：2D / HWC / CHW / NHWC / NCHW。"""
        shape = tuple(int(size) for size in shape)
        ndim = len(shape)
        if ndim == 2:
            return "2D"
        if ndim == 3:
            if mode == self.MODE_HWC:
                return "HWC"
            if mode == self.MODE_CHW:
                return "CHW"
            return self._auto_detect(shape)
        if ndim == 4:
            if mode == self.MODE_HWC:
                return "NHWC"
            if mode == self.MODE_CHW:
                return "NCHW"
            # N 固定为 d0；AUTO 只比较空间/通道所在的 d1 与 d3。
            return "NCHW" if shape[1] < shape[3] else "NHWC"
        raise DimensionError(f"不支持 {ndim} 维数组，仅支持 2D / 3D / 4D 图像数据")

    @staticmethod
    def _auto_detect(shape: tuple) -> str:
        """3D AUTO：比较首尾维度，较小者推测为通道维。"""
        first, _, last = shape
        return "CHW" if first < last else "HWC"

    @staticmethod
    def frame_count(shape: tuple) -> int:
        """返回 squeeze 后张量的帧数；2D/3D 恒为 1。"""
        shape = tuple(shape)
        if len(shape) == 4:
            return max(1, int(shape[0]))
        return 1

    def to_hwc(
        self, data: np.ndarray, mode: str = "AUTO", frame_index: int = 0
    ) -> tuple:
        """将数组统一转换为当前帧的 ``(H, W, C)`` 零拷贝视图。

        返回 ``(hwc_array, layout)``。4D 帧索引在两端钳位，切片与
        ``transpose`` 均不复制底层像素数据。
        """
        data = np.asarray(data)
        if data.ndim < 2 or data.ndim > 4:
            raise DimensionError(
                f"不支持 {data.ndim} 维数组: shape={data.shape}，仅支持 2D / 3D / 4D"
            )
        if any(size <= 0 for size in data.shape):
            raise DimensionError(f"空维度无法作为图像显示: shape={data.shape}")

        layout = self.detect(data.shape, mode)
        if layout == "2D":
            return data[:, :, np.newaxis], layout
        if layout == "CHW":
            return np.transpose(data, (1, 2, 0)), layout
        if layout == "HWC":
            return data, layout

        frames = self.frame_count(data.shape)
        try:
            requested = int(frame_index)
        except (TypeError, ValueError):
            requested = 0
        frame = max(0, min(frames - 1, requested))
        current = data[frame]
        if layout == "NCHW":
            return np.transpose(current, (1, 2, 0)), layout
        return current, layout

    def channel_count(self, shape: tuple, mode: str = "AUTO") -> int:
        shape = tuple(shape)
        layout = self.detect(shape, mode)
        if layout == "2D":
            return 1
        if layout in ("CHW", "NCHW"):
            return int(shape[0] if layout == "CHW" else shape[1])
        return int(shape[2] if layout == "HWC" else shape[3])
