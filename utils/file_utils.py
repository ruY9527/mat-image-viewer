"""支持格式与文件夹扫描工具（保留旧函数名兼容）。"""

from pathlib import Path

import config


def is_supported_file(path) -> bool:
    return Path(path).suffix.lower() in config.SUPPORTED_EXTENSIONS


def is_mat_file(path) -> bool:
    """保留旧 API：仅判断 MATLAB .mat。"""
    return Path(path).suffix.lower() == config.MAT_EXTENSION


def find_data_files(folder, recursive: bool = config.RECURSIVE_SEARCH) -> list:
    """搜索文件夹内全部受支持的数据文件，按名称排序。"""
    folder = Path(folder)
    if not folder.is_dir():
        return []
    candidates = folder.rglob("*") if recursive else folder.glob("*")
    return sorted(
        (p for p in candidates if p.is_file() and p.stat().st_size > 0 and is_supported_file(p)),
        key=lambda p: str(p).lower(),
    )


def find_mat_files(folder, recursive: bool = config.RECURSIVE_SEARCH) -> list:
    """旧名称兼容入口；v1.3 起返回所有受支持格式。"""
    return find_data_files(folder, recursive)
