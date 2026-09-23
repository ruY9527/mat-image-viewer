"""MAT 文件内部变量的数据模型"""

from dataclasses import dataclass

import numpy as np


@dataclass
class MatVariable:
    name: str
    data: np.ndarray

    @property
    def shape(self) -> tuple:
        return tuple(self.data.shape)

    @property
    def ndim(self) -> int:
        return self.data.ndim

    @property
    def dtype(self) -> str:
        return str(self.data.dtype)

    @property
    def is_image_like(self) -> bool:
        """二维或三维数组才视为可显示的图像数据"""
        return self.data.ndim in (2, 3)

    def describe(self) -> str:
        return f"Shape: {self.shape}  dtype: {self.dtype}"
