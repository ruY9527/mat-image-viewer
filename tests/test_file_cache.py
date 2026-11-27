"""P1-3：文件 LRU 的容量、顺序、释放与占用统计测试。"""

from pathlib import Path

import numpy as np

from app.controllers.file_controller import FileController
from models.mat_file import MatFile
from models.mat_variable import MatVariable


def _mat_file(name: str, array: np.ndarray) -> MatFile:
    return MatFile(Path(f"{name}.mat"), [MatVariable("image", array)])


def test_lru_uses_recency_and_evicts_least_recently_used():
    controller = FileController(max_items=2, max_mb=1024)
    a = _mat_file("a", np.zeros(10, dtype=np.uint8))
    b = _mat_file("b", np.zeros(20, dtype=np.uint8))
    c = _mat_file("c", np.zeros(30, dtype=np.uint8))
    controller.remember(a.path, a)
    controller.remember(b.path, b)
    assert controller.cached(a.path) is a  # a 成为最新，b 是最旧

    controller.remember(c.path, c)
    assert controller.cached(a.path) is a
    assert controller.cached(b.path) is None
    assert controller.cached(c.path) is c
    assert controller.cache_bytes == 40
    assert controller.cache_info()["count"] == 2

    controller.clear_cache()
    assert controller.cache_bytes == 0
    assert controller.cache_info()["count"] == 0


def test_byte_capacity_and_replacement_do_not_double_count():
    controller = FileController(max_items=20, max_mb=1)
    a = _mat_file("a", np.zeros(600_000, dtype=np.uint8))
    b = _mat_file("b", np.zeros(600_000, dtype=np.uint8))
    controller.remember(a.path, a)
    controller.remember(b.path, b)
    assert controller.cached(a.path) is None
    assert controller.cached(b.path) is b
    assert controller.cache_bytes == 600_000

    replacement = _mat_file("b", np.zeros(100, dtype=np.uint8))
    controller.remember(b.path, replacement)
    assert controller.cache_bytes == 100
    assert controller.cache_info()["count"] == 1


def test_lazy_data_bytes_refresh_and_eviction_release():
    controller = FileController(max_items=1, max_mb=1)
    variable = MatVariable(
        "HSI",
        shape=(2, 2, 300_000),
        dtype="float64",
        loader=lambda: np.ones((2, 2, 300_000), dtype=np.float64),
    )
    lazy_file = MatFile(Path("lazy.mat"), [variable], format="hdf5")
    controller.remember(lazy_file.path, lazy_file)
    assert controller.cache_bytes == 0

    variable.ensure_loaded()
    controller.refresh_cache()
    assert not variable.is_loaded
    assert controller.cache_info()["count"] == 0
    assert controller.cache_bytes == 0


def test_cache_limit_updates_notify_and_evict():
    notifications = []
    controller = FileController(
        max_items=3, max_mb=1024, on_cache_changed=notifications.append
    )
    for index in range(3):
        item = _mat_file(str(index), np.zeros(index + 1, dtype=np.uint8))
        controller.remember(item.path, item)
    controller.set_limits(max_items=1, max_mb=1)
    assert controller.cache_info()["count"] == 1
    assert controller.cached(Path("2.mat")) is not None
    assert notifications[-1] == controller.cache_bytes
