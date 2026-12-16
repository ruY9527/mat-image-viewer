"""通用 HDF5 读取器，保持原生 C Row-Major 轴顺序。"""

from pathlib import Path

import h5py
import numpy as np

import config
from core.readers.base import BaseReader, ReaderError
from models.mat_file import MatFile
from models.mat_variable import MatVariable


class Hdf5Reader(BaseReader):
    extensions = (".h5", ".hdf5")

    def read(self, path: Path) -> MatFile:
        path = Path(path)
        variables = []
        try:
            with h5py.File(str(path), "r") as h5:
                self._collect(h5, "", variables, path)
        except ReaderError:
            raise
        except (OSError, ValueError) as exc:
            raise ReaderError(f"无法读取 HDF5 文件 {path.name}: {exc}") from exc
        if not variables:
            raise ReaderError(f"HDF5 文件中没有可用的数值变量: {path.name}")
        return MatFile(path, variables, format="h5")

    def _collect(self, group, prefix: str, variables: list, source_path: Path) -> None:
        for key in group.keys():
            item = group[key]
            name = f"{prefix}{key}"
            if isinstance(item, h5py.Group):
                self._collect(item, name + "/", variables, source_path)
                continue
            if not isinstance(item, h5py.Dataset):
                continue
            if not (np.issubdtype(item.dtype, np.number) or np.issubdtype(item.dtype, np.bool_)):
                continue
            shape = tuple(item.shape)
            if config.AUTO_SQUEEZE:
                shape = tuple(size for size in shape if size != 1)
            variables.append(
                MatVariable(
                    name,
                    shape=shape,
                    dtype=str(item.dtype),
                    loader=self._make_loader(source_path, item.name),
                )
            )

    @staticmethod
    def _make_loader(path: Path, dataset_path: str):
        def load_dataset() -> np.ndarray:
            with h5py.File(str(path), "r") as h5:
                array = np.asarray(h5[dataset_path])
            return np.squeeze(array) if config.AUTO_SQUEEZE else array

        return load_dataset
