"""文件控制器

统一处理文件选择与按实际已加载字节数限制的 LRU 缓存。
读取工作由 app.workers.file_loader 在线程池中执行，本类只在 GUI 线程
保存结果，避免工作线程与界面操作同时修改缓存。
"""

from collections import OrderedDict
from collections.abc import Callable
from pathlib import Path

from PySide6.QtCore import QSettings
from PySide6.QtWidgets import QFileDialog, QWidget

import config
from core.mat_reader import MatReadError
from core.readers.base import ReaderError
from core.readers.registry import ReaderRegistry
from models.mat_file import MatFile
from utils.file_utils import find_data_files


class FileController:
    def __init__(
        self,
        max_items: int = config.FILE_CACHE_MAX_ITEMS,
        max_mb: int = config.FILE_CACHE_MAX_MB,
        on_cache_changed: Callable[[int], None] | None = None,
    ):
        self.reader = ReaderRegistry()
        self._cache: OrderedDict[str, MatFile] = OrderedDict()
        self._cache_bytes = 0
        self.max_items = max(1, int(max_items))
        self.max_bytes = max(1, int(max_mb)) * 1024 * 1024
        self._on_cache_changed = on_cache_changed

    # ----------------------------------------------------------
    # 文件选择
    # ----------------------------------------------------------

    def ask_open_file(self, parent: QWidget | None = None) -> Path | None:
        path, _ = QFileDialog.getOpenFileName(
            parent,
            "打开数据文件",
            config.DEFAULT_PATH,
            self.reader.file_dialog_filter(),
        )
        return Path(path) if path else None

    def ask_open_folder(self, parent: QWidget | None = None) -> list[Path]:
        folder = QFileDialog.getExistingDirectory(
            parent, "选择包含数据文件的文件夹", config.DEFAULT_PATH
        )
        if not folder:
            return []
        return self.list_mat_files(folder)

    @staticmethod
    def list_mat_files(folder: str | Path) -> list[Path]:
        """旧名称兼容：列出文件夹内全部受支持的数据文件。"""
        return find_data_files(folder, recursive=config.RECURSIVE_SEARCH)

    # ----------------------------------------------------------
    # 偏好持久化（QSettings）
    # ----------------------------------------------------------

    def load_preferences(self, settings: QSettings):
        """从 QSettings 恢复路径与缓存偏好；配置路径不存在时回退到用户主目录。"""
        raw_path = settings.value(
            "paths/default_path", config.DEFAULT_PATH, type=str
        )
        path = Path(raw_path).expanduser()
        config.DEFAULT_PATH = str(path if path.is_dir() else Path.home())

        config.RECURSIVE_SEARCH = bool(
            settings.value(
                "paths/recursive_search",
                config.FACTORY_DEFAULTS["RECURSIVE_SEARCH"],
                type=bool,
            )
        )
        self.max_items = max(
            1,
            int(
                settings.value(
                    "paths/cache_max_items",
                    config.FACTORY_DEFAULTS["FILE_CACHE_MAX_ITEMS"],
                    type=int,
                )
            ),
        )
        self.max_bytes = max(
            1,
            int(
                settings.value(
                    "paths/cache_max_mb",
                    config.FACTORY_DEFAULTS["FILE_CACHE_MAX_MB"],
                    type=int,
                )
            ),
        ) * 1024 * 1024

    def save_preferences(self, settings: QSettings):
        settings.setValue("paths/default_path", config.DEFAULT_PATH)
        settings.setValue("paths/recursive_search", config.RECURSIVE_SEARCH)
        settings.setValue("paths/cache_max_items", self.max_items)
        settings.setValue("paths/cache_max_mb", self.max_bytes // (1024 * 1024))

    # ----------------------------------------------------------
    # LRU 缓存
    # ----------------------------------------------------------

    def cached(self, path: str | Path) -> MatFile | None:
        """命中时将条目移到队尾；不存在时不执行磁盘读取。"""
        key = self._cache_key(path)
        mat_file = self._cache.get(key)
        if mat_file is not None:
            self._cache.move_to_end(key)
        return mat_file

    def remember(self, path: str | Path, mat_file: MatFile) -> MatFile:
        """由 GUI 线程合并线程池读取结果，并执行 LRU 淘汰。"""
        key = self._cache_key(path)
        old = self._cache.pop(key, None)
        if old is not None:
            self._cache_bytes -= old.nbytes
            if old is not mat_file:
                old.release()
        self._cache[key] = mat_file
        self._cache_bytes += mat_file.nbytes
        self._evict()
        self._notify_cache_changed()
        return mat_file

    def load(self, path: str | Path) -> MatFile:
        """同步读取入口，供无界面调用与兼容性测试使用。"""
        cached = self.cached(path)
        if cached is not None:
            return cached
        mat_file = self.reader.read(Path(path))
        return self.remember(path, mat_file)

    def refresh_cache(self):
        """懒加载完成后重新统计实际字节数并执行容量约束。"""
        self._cache_bytes = sum(item.nbytes for item in self._cache.values())
        self._evict()
        self._notify_cache_changed()

    def set_limits(self, max_items: int, max_mb: int):
        """更新容量并立即淘汰超限条目。"""
        self.max_items = max(1, int(max_items))
        self.max_bytes = max(1, int(max_mb)) * 1024 * 1024
        self._evict()
        self._notify_cache_changed()

    def clear_cache(self):
        """释放全部文件缓存及 v7.3 懒加载数组。"""
        for mat_file in self._cache.values():
            mat_file.release()
        self._cache.clear()
        self._cache_bytes = 0
        self._notify_cache_changed()

    @property
    def cache_bytes(self) -> int:
        return self._cache_bytes

    def cache_info(self) -> dict[str, int]:
        return {
            "count": len(self._cache),
            "bytes": self._cache_bytes,
            "max_items": self.max_items,
            "max_bytes": self.max_bytes,
        }

    def _evict(self):
        while self._cache and (
            len(self._cache) > self.max_items or self._cache_bytes > self.max_bytes
        ):
            _, oldest = self._cache.popitem(last=False)
            self._cache_bytes -= oldest.nbytes
            oldest.release()

    def _notify_cache_changed(self):
        if self._on_cache_changed is not None:
            self._on_cache_changed(self._cache_bytes)

    @staticmethod
    def _cache_key(path: str | Path) -> str:
        return str(Path(path).resolve())

    # ----------------------------------------------------------
    # 错误消息
    # ----------------------------------------------------------

    @staticmethod
    def error_text(exc: Exception) -> str:
        if isinstance(exc, (MatReadError, ReaderError)):
            return str(exc)
        return f"读取数据文件时发生未知错误：\n{exc}"
