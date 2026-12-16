"""MAT Image Viewer 多格式读取器注册表。"""

from core.readers.base import BaseReader, ReaderError
from core.readers.registry import ReaderRegistry

__all__ = ["BaseReader", "ReaderError", "ReaderRegistry"]
