"""NumPy .npy/.npz 读取器；始终禁用 pickle。"""

from pathlib import Path
from zipfile import BadZipFile, ZipFile

import numpy as np

from core.readers.base import BaseReader, ReaderError
from models.mat_file import MatFile
from models.mat_variable import MatVariable

_PICKLE_ERROR = "不支持含 Pickle 对象的 .npy/.npz 文件"


def _reject_object(array_or_dtype) -> None:
    dtype = getattr(array_or_dtype, "dtype", array_or_dtype)
    if np.dtype(dtype).hasobject:
        raise ReaderError(_PICKLE_ERROR)


def _read_npy(path: Path) -> MatFile:
    try:
        array = np.load(path, allow_pickle=False)
        _reject_object(array)
    except ReaderError:
        raise
    except (ValueError, OSError, EOFError) as exc:
        if "object" in str(exc).lower() or "pickle" in str(exc).lower():
            raise ReaderError(_PICKLE_ERROR) from exc
        raise ReaderError(f"无法读取 NumPy 文件 {path.name}: {exc}") from exc
    return MatFile(path, [MatVariable(path.stem, np.asarray(array))], format="npy")


def _npz_header(path: Path, entry: str) -> tuple[tuple[int, ...], str]:
    """只读取 ZIP 中单个 NPY 头，避免为元数据加载所有数组。"""
    with ZipFile(path, "r") as archive:
        with archive.open(entry) as stream:
            version = np.lib.format.read_magic(stream)
            if version == (1, 0):
                shape, fortran, dtype = np.lib.format.read_array_header_1_0(stream)
            elif version in ((2, 0), (3, 0)):
                shape, fortran, dtype = np.lib.format.read_array_header_2_0(stream)
            else:
                raise ReaderError(f"不支持的 NPY 版本 {version}: {entry}")
    _reject_object(dtype)
    if fortran:
        # np.load 会正确恢复 F-order 数组；shape/dtype 无需在元数据层改变。
        pass
    return tuple(shape), str(dtype)


def _make_npz_loader(path: Path, key: str):
    def load_array() -> np.ndarray:
        try:
            with np.load(path, allow_pickle=False) as archive:
                array = np.asarray(archive[key])
            _reject_object(array)
            return array
        except ReaderError:
            raise
        except (ValueError, OSError, KeyError) as exc:
            if "object" in str(exc).lower() or "pickle" in str(exc).lower():
                raise ReaderError(_PICKLE_ERROR) from exc
            raise ReaderError(f"无法读取 NPZ 变量 {key}: {exc}") from exc

    return load_array


def _read_npz(path: Path) -> MatFile:
    variables = []
    try:
        with ZipFile(path, "r") as archive:
            entries = [name for name in archive.namelist() if name.endswith(".npy")]
        for entry in entries:
            key = entry[:-4]
            shape, dtype = _npz_header(path, entry)
            variables.append(
                MatVariable(key, shape=shape, dtype=dtype, loader=_make_npz_loader(path, key))
            )
    except ReaderError:
        raise
    except (BadZipFile, ValueError, OSError, EOFError) as exc:
        if "object" in str(exc).lower() or "pickle" in str(exc).lower():
            raise ReaderError(_PICKLE_ERROR) from exc
        raise ReaderError(f"无法读取 NumPy 压缩包 {path.name}: {exc}") from exc
    if not variables:
        raise ReaderError(f"NPZ 文件中没有 .npy 数组: {path.name}")
    return MatFile(path, variables, format="npz")


class NpyReader(BaseReader):
    extensions = (".npy", ".npz")

    def read(self, path: Path) -> MatFile:
        path = Path(path)
        return _read_npz(path) if path.suffix.lower() == ".npz" else _read_npy(path)
