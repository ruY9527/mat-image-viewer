"""多格式读取器抽象与共享异常。"""

from abc import ABC, abstractmethod
from pathlib import Path

from models.mat_file import MatFile


class ReaderError(Exception):
    """数据文件读取失败。"""


class BaseReader(ABC):
    """按扩展名注册的统一数据文件读取器。"""

    extensions: tuple[str, ...] = ()

    @abstractmethod
    def read(self, path: Path) -> MatFile:
        """读取路径并返回统一 MatFile 数据模型。"""
        raise NotImplementedError
