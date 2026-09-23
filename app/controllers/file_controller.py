"""文件加载控制器

负责打开文件 / 文件夹对话框、搜索 .mat 文件、
调用 MatReader 读取并缓存 MatFile。
"""

from pathlib import Path

from PySide6.QtWidgets import QFileDialog

import config
from core.mat_reader import MatReadError, MatReader
from models.mat_file import MatFile
from utils.file_utils import find_mat_files


class FileController:
    def __init__(self):
        self._reader = MatReader()
        self._cache = {}  # path -> MatFile

    # ----------------------------------------------------------
    # 对话框
    # ----------------------------------------------------------

    def ask_open_file(self, parent=None) -> Path | None:
        path, _ = QFileDialog.getOpenFileName(
            parent,
            "打开 MAT 文件",
            config.DEFAULT_PATH,
            "MAT Files (*.mat)",
        )
        return Path(path) if path else None

    def ask_open_folder(self, parent=None) -> list:
        folder = QFileDialog.getExistingDirectory(
            parent, "打开 MAT 文件夹", config.DEFAULT_PATH
        )
        if not folder:
            return []
        return find_mat_files(folder, recursive=config.RECURSIVE_SEARCH)

    # ----------------------------------------------------------
    # 读取
    # ----------------------------------------------------------

    def load(self, path) -> MatFile:
        """读取 MAT 文件（带缓存）"""
        path = Path(path)
        key = str(path)
        if key not in self._cache:
            self._cache[key] = self._reader.read(path)
        return self._cache[key]

    def clear_cache(self):
        self._cache.clear()

    @staticmethod
    def error_text(exc: Exception) -> str:
        if isinstance(exc, MatReadError):
            return str(exc)
        return f"读取 MAT 文件失败: {exc}"
