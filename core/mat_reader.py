"""MAT 文件读取

优先使用 scipy.io.loadmat (v7.2 及以下)，
若失败则自动回退到 h5py (MATLAB v7.3 HDF5 格式)。
"""

from pathlib import Path

import h5py
import numpy as np
from scipy.io import loadmat
from scipy.io.matlab import mat_struct

import config
from models.mat_file import MatFile
from models.mat_variable import MatVariable


class MatReadError(Exception):
    """MAT 文件读取失败"""


class MatReader:
    """统一的 .mat 文件读取入口"""

    def read(self, path) -> MatFile:
        path = Path(path)
        if not path.is_file():
            raise MatReadError(f"文件不存在: {path}")

        try:
            return self._read_with_scipy(path)
        except NotImplementedError:
            # scipy 对 v7.3 文件抛出 NotImplementedError
            return self._read_with_h5py(path)
        except Exception as exc:
            # 其它读取错误也尝试 h5py，再失败则抛出
            try:
                return self._read_with_h5py(path)
            except Exception:
                raise MatReadError(f"无法读取 MAT 文件: {path}\n{exc}") from exc

    # ----------------------------------------------------------
    # scipy (v7.2 及以下)
    # ----------------------------------------------------------

    def _read_with_scipy(self, path: Path) -> MatFile:
        raw = loadmat(
            str(path),
            squeeze_me=config.AUTO_SQUEEZE,
            struct_as_record=False,
        )
        variables = []
        for name, value in raw.items():
            if self._is_metadata(name):
                continue
            self._extract_scipy_variables(name, value, variables)
        if not variables:
            raise MatReadError(f"文件中没有可用的数值变量: {path.name}")
        return MatFile(path=path, variables=variables, format="scipy")

    @classmethod
    def _extract_scipy_variables(cls, name, value, variables: list, depth: int = 0):
        """递归展开 MATLAB struct / cell，数值数组直接收录。

        命名规则：struct 字段用 ``/`` 拼接，cell 元素用 ``[i]`` 标注；
        达到最大递归深度或遇到空项/非数值项时安全跳过。
        """
        if depth > config.MAX_STRUCT_DEPTH:
            return

        if isinstance(value, mat_struct):
            for field in getattr(value, "_fieldnames", ()):
                cls._extract_scipy_variables(
                    f"{name}/{field}", getattr(value, field), variables, depth + 1
                )
            return

        if isinstance(value, dict):
            for field, item in value.items():
                cls._extract_scipy_variables(
                    f"{name}/{field}", item, variables, depth + 1
                )
            return

        array = np.asarray(value, dtype=object) if isinstance(value, (list, tuple)) else np.asarray(value)
        if array.dtype == object and array.ndim > 0:
            # MATLAB cell 或 struct 数组：按展平索引逐个展开。
            for index, item in enumerate(array.flat):
                if item is None:
                    continue
                if isinstance(item, (np.ndarray, list, tuple)) and np.asarray(item).size == 0:
                    continue
                cls._extract_scipy_variables(
                    f"{name}[{index}]", item, variables, depth + 1
                )
            return

        if isinstance(array, np.ndarray) and np.issubdtype(array.dtype, np.number):
            variables.append(MatVariable(name=name, data=array))

    # ----------------------------------------------------------
    # h5py (MATLAB v7.3)
    # ----------------------------------------------------------

    def _read_with_h5py(self, path: Path) -> MatFile:
        variables = []
        with h5py.File(str(path), "r") as h5:
            self._collect_hdf5_datasets(h5, "", variables)
        if not variables:
            raise MatReadError(f"v7.3 文件中没有可用的数值变量: {path.name}")
        return MatFile(path=path, variables=variables, format="hdf5")

    def _collect_hdf5_datasets(self, group, prefix: str, variables: list):
        """只收集 HDF5 元数据，数据读取延迟到 MatVariable.data。"""
        source_path = Path(group.file.filename)
        for key in group.keys():
            if key in (config.HDF5_REFS_GROUP, config.HDF5_SUBSYSTEM_GROUP):
                continue
            item = group[key]
            name = f"{prefix}{key}"
            if isinstance(item, h5py.Dataset):
                if not np.issubdtype(item.dtype, np.number):
                    continue
                shape = tuple(item.shape)
                if item.ndim >= 2:
                    shape = tuple(reversed(shape))
                if config.AUTO_SQUEEZE:
                    shape = tuple(size for size in shape if size != 1)
                variables.append(
                    MatVariable(
                        name=name,
                        shape=shape,
                        dtype=str(item.dtype),
                        loader=self._make_hdf5_loader(source_path, item.name),
                    )
                )
            elif isinstance(item, h5py.Group):
                self._collect_hdf5_datasets(item, name + "/", variables)

    @staticmethod
    def _make_hdf5_loader(path: Path, dataset_path: str):
        """创建独立打开文件的加载器，避免持有已关闭的 h5py 对象。"""

        def load_dataset() -> np.ndarray:
            with h5py.File(str(path), "r") as h5:
                array = np.asarray(h5[dataset_path])
            # HDF5 中 MATLAB 数组按列优先存储，需要反转轴顺序
            if array.ndim >= 2:
                array = np.transpose(array, axes=tuple(reversed(range(array.ndim))))
            if config.AUTO_SQUEEZE:
                array = np.squeeze(array)
            return array

        return load_dataset

    # ----------------------------------------------------------

    @staticmethod
    def _is_metadata(name: str) -> bool:
        if not config.IGNORE_MAT_METADATA:
            return False
        return name in config.MAT_METADATA_KEYS or name.startswith("__")
