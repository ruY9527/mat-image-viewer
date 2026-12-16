"""按扩展名路由的轻量 Reader Registry。"""

from pathlib import Path

from core.readers.base import BaseReader, ReaderError
from core.readers.envi_reader import EnviReader
from core.readers.hdf5_reader import Hdf5Reader
from core.readers.mat_reader import MatFileReader
from core.readers.npy_reader import NpyReader
from core.readers.tiff_reader import TiffReader
from models.mat_file import MatFile


class ReaderRegistry:
    def __init__(self, readers: list[BaseReader] | None = None):
        readers = readers or [MatFileReader(), NpyReader(), Hdf5Reader(), TiffReader(), EnviReader()]
        self._readers: dict[str, BaseReader] = {}
        for reader in readers:
            for extension in reader.extensions:
                normalized = extension.lower()
                if normalized in self._readers:
                    raise ValueError(f"重复注册扩展名: {normalized}")
                self._readers[normalized] = reader

    def supported_extensions(self) -> tuple[str, ...]:
        return tuple(self._readers)

    def file_dialog_filter(self) -> str:
        extensions = self.supported_extensions()
        patterns = " ".join(f"*{extension}" for extension in extensions)
        groups = [
            f"所有支持格式 ({patterns})",
            "MATLAB 文件 (*.mat)",
            "NumPy 文件 (*.npy *.npz)",
            "HDF5 文件 (*.h5 *.hdf5)",
            "TIFF 图像 (*.tif *.tiff)",
            "ENVI 头文件 (*.hdr)",
            "所有文件 (*)",
        ]
        return ";;".join(groups)

    def supports(self, path: str | Path) -> bool:
        return Path(path).suffix.lower() in self._readers

    def read(self, path: str | Path) -> MatFile:
        path = Path(path)
        if not path.is_file():
            raise ReaderError(f"文件不存在: {path}")
        if path.stat().st_size <= 0:
            raise ReaderError(f"文件为空: {path.name}")
        reader = self._readers.get(path.suffix.lower())
        if reader is None:
            raise ReaderError(f"不支持的文件格式: {path.suffix or '(无扩展名)'}")
        return reader.read(path)
