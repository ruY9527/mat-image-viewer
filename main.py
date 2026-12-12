"""MAT Image Viewer 程序入口"""

import os
import sys
from pathlib import Path


def _sanitize_dll_path():
    """仅在打包后的 exe 中执行（辅助防护，主修复见 MATImageViewer.spec）：

    用户系统 PATH 中若包含 Anaconda / MATLAB / MinGW 等目录，
    其中的第三方 DLL 可能干扰 Qt6 依赖解析。
    这里在导入 PySide6 之前将 PATH 收敛为白名单（仅保留 Windows 系统
    目录与程序自身目录），冻结后的进程不依赖 PATH 中的任何内容。
    """
    if not getattr(sys, "frozen", False):
        return

    app_dir = Path(sys.executable).resolve().parent
    internal = app_dir / "_internal"

    system_root = Path(os.environ.get("SystemRoot", r"C:\Windows")).resolve()
    allowed = [str(app_dir)]
    if internal.is_dir():
        allowed.append(str(internal))

    for entry in os.environ.get("PATH", "").split(os.pathsep):
        if not entry:
            continue
        try:
            resolved = Path(entry).resolve()
        except OSError:
            continue
        # 仅保留 Windows 系统目录 (System32 等)
        if system_root in resolved.parents or resolved == system_root:
            allowed.append(entry)

    os.environ["PATH"] = os.pathsep.join(allowed)

    # 显式将程序目录与 _internal 加入 DLL 搜索路径，保证优先命中
    for dll_dir in (str(app_dir), str(internal)):
        if Path(dll_dir).is_dir():
            try:
                os.add_dll_directory(dll_dir)
            except (AttributeError, OSError):
                pass


_sanitize_dll_path()

# 保证打包后也能正确导入项目模块
sys.path.insert(0, str(Path(__file__).resolve().parent))

from PySide6.QtWidgets import QApplication

import config
from app.main_window import MainWindow


# 这些 Qt 参数后面还跟着一个值，需要与该值一并跳过
_QT_VALUE_FLAGS = {"--platform", "-platform", "--style", "-style", "-display"}


def _startup_paths(argv: list[str]) -> list[Path]:
    """提取命令行中的文件路径；Qt 自身参数（含其取值）直接忽略。

    不存在或非法路径不做过滤，交由 MainWindow 在状态栏给出温和提示。
    """
    paths = []
    skip_value = False
    for arg in argv:
        if skip_value:
            skip_value = False
            continue
        if not arg:
            continue
        if arg.startswith("-"):
            skip_value = arg.split("=")[0] in _QT_VALUE_FLAGS and "=" not in arg
            continue
        paths.append(Path(arg).expanduser())
    return paths


def main():
    app = QApplication(sys.argv)
    app.setApplicationName(config.APP_NAME)
    app.setOrganizationName("mat-image-viewer")

    window = MainWindow(_startup_paths(sys.argv[1:]))
    window.show()
    sys.exit(app.exec())


if __name__ == "__main__":
    main()
