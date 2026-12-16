"""MAT 文件后台读取任务。

工作线程只解析文件，结果通过 Qt 信号返回 GUI 线程；请求编号用于丢弃
已被更新选择取代的结果。
"""

from pathlib import Path

from PySide6.QtCore import QObject, QRunnable, Signal, Slot

from core.readers.registry import ReaderRegistry


class FileLoaderSignals(QObject):
    loaded = Signal(int, object)  # request_id, MatFile
    failed = Signal(int, str, str)  # request_id, error_type, message


class FileLoadWorker(QRunnable):
    """在 QThreadPool 中独立读取一个 MAT 文件。"""

    def __init__(self, path: str | Path, request_id: int, reader=None):
        super().__init__()
        self.path = Path(path)
        self.request_id = int(request_id)
        self.reader = reader if reader is not None else ReaderRegistry()
        self.signals = FileLoaderSignals()

    @Slot()
    def run(self):
        try:
            mat_file = self.reader.read(self.path)
        except Exception as exc:
            self.signals.failed.emit(
                self.request_id, type(exc).__name__, str(exc)
            )
        else:
            self.signals.loaded.emit(self.request_id, mat_file)
