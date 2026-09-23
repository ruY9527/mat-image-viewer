"""文件工具"""

from pathlib import Path

import config


def is_mat_file(path) -> bool:
    return Path(path).suffix.lower() == config.MAT_EXTENSION


def find_mat_files(folder, recursive: bool = config.RECURSIVE_SEARCH) -> list:
    """搜索文件夹中的 .mat 文件，返回排序后的 Path 列表"""
    folder = Path(folder)
    if not folder.is_dir():
        return []
    pattern = f"*{config.MAT_EXTENSION}"
    if recursive:
        files = folder.rglob(pattern)
    else:
        files = folder.glob(pattern)
    return sorted((p for p in files if p.is_file()), key=lambda p: p.name.lower())
