"""MAT 文件内部变量的数据模型，支持 v7.3 数据懒加载。"""

from dataclasses import dataclass, field
from typing import Callable

import numpy as np


@dataclass(init=False)
class MatVariable:
    """变量元数据与数据持有者。

    普通 MAT 变量直接传入 ``data``；v7.3 变量只传入元数据和 ``loader``，
    第一次访问 ``data`` 或调用 ``ensure_loaded()`` 时才读取 HDF5 数据集。
    """

    name: str
    _data: np.ndarray | None = field(default=None, repr=False)
    _shape: tuple = field(default_factory=tuple)
    _dtype: str = "unknown"
    _loader: Callable[[], np.ndarray] | None = field(default=None, repr=False)

    def __init__(
        self,
        name: str,
        data: np.ndarray | None = None,
        *,
        shape: tuple | None = None,
        dtype: str | None = None,
        loader: Callable[[], np.ndarray] | None = None,
    ):
        self.name = name
        self._loader = loader
        self._data = None
        if data is not None:
            self._data = np.asarray(data)
            self._shape = tuple(self._data.shape)
            self._dtype = str(self._data.dtype)
        else:
            if loader is None:
                raise ValueError("MatVariable 需要 data 或 loader")
            if shape is None or dtype is None:
                raise ValueError("懒加载变量必须提供 shape 与 dtype")
            self._shape = tuple(shape)
            self._dtype = str(dtype)

    @property
    def data(self) -> np.ndarray:
        """返回数组；懒加载变量仅在此处触发真实读取。"""
        return self.ensure_loaded()

    @data.setter
    def data(self, value: np.ndarray):
        """保留原公开字段的赋值语义，并解除旧懒加载器绑定。"""
        array = np.asarray(value)
        self._data = array
        self._shape = tuple(array.shape)
        self._dtype = str(array.dtype)
        self._loader = None

    @property
    def shape(self) -> tuple:
        return self._shape

    @property
    def ndim(self) -> int:
        return len(self._shape)

    @property
    def dtype(self) -> str:
        return self._dtype

    @property
    def is_loaded(self) -> bool:
        return self._data is not None

    @property
    def nbytes(self) -> int:
        """当前已分配的数据字节数；未加载的懒变量计为 0。"""
        return int(self._data.nbytes) if self._data is not None else 0

    @property
    def is_image_like(self) -> bool:
        """squeeze 后为 2D/3D/4D 的数组可显示，不触发懒数据读取。"""
        if self.ndim in (2, 3):
            return True  # 保留旧版对含 singleton 的 2D/3D 变量过滤语义
        return sum(size != 1 for size in self._shape) in (2, 3, 4)

    def ensure_loaded(self) -> np.ndarray:
        """加载并缓存真实数组，后续访问复用同一对象。"""
        if self._data is None:
            if self._loader is None:
                raise RuntimeError(f"变量 {self.name} 的数据已释放且没有加载器")
            array = np.asarray(self._loader())
            self._data = array
            self._shape = tuple(array.shape)
            self._dtype = str(array.dtype)
        return self._data

    def release(self):
        """释放懒加载数组；普通数组由 MatFile 被移除后自然回收。"""
        if self._loader is not None:
            self._data = None

    def describe(self) -> str:
        return f"Shape: {self.shape}  dtype: {self.dtype}"
