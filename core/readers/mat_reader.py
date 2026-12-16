"""现有 MAT 读取器的 Registry 适配器。"""

from pathlib import Path

from core.mat_reader import MatReader
from core.readers.base import BaseReader
from models.mat_file import MatFile


class MatFileReader(BaseReader):
    extensions = (".mat",)

    def __init__(self):
        self._reader = MatReader()

    def read(self, path: Path) -> MatFile:
        return self._reader.read(Path(path))
