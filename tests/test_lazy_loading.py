"""P1-5：v7.3 元数据、懒加载与释放测试。"""

from pathlib import Path

import h5py
import numpy as np

from core.mat_reader import MatReader
from models.mat_variable import MatVariable


TESTDATA = Path(__file__).parents[1] / "testdata"


def test_lazy_variable_uses_metadata_until_data_access():
    calls = []

    def loader():
        calls.append(1)
        return np.arange(24, dtype=np.float32).reshape(4, 3, 2)

    variable = MatVariable(
        "HSI", shape=(4, 3, 2), dtype="float32", loader=loader
    )
    assert variable.is_image_like
    assert variable.nbytes == 0
    assert calls == []

    first = variable.data
    assert first.shape == (4, 3, 2)
    assert variable.ensure_loaded() is first
    assert variable.nbytes == first.nbytes
    assert len(calls) == 1

    variable.release()
    assert not variable.is_loaded
    assert variable.shape == (4, 3, 2)
    assert np.array_equal(variable.data, first)
    assert len(calls) == 2


def test_data_assignment_preserves_public_writable_field_semantics():
    """直接赋值同步元数据，并避免 release 后重新读取旧 HDF5 数据。"""
    variable = MatVariable(
        "image",
        shape=(2, 2),
        dtype="float32",
        loader=lambda: (_ for _ in ()).throw(AssertionError("不应调用旧加载器")),
    )
    replacement = np.arange(6, dtype=np.int16).reshape(2, 3)
    variable.data = replacement

    assert variable.data is replacement
    assert variable.shape == (2, 3)
    assert variable.dtype == "int16"
    variable.release()
    assert variable.data is replacement


def test_real_v73_reads_no_dataset_during_file_parse():
    path = TESTDATA / "demo_v73.mat"
    reader = MatReader()
    original_array = h5py.Dataset.__array__
    reads = []

    def tracked_array(self, *args, **kwargs):
        reads.append(self.name)
        return original_array(self, *args, **kwargs)

    # __array__ 是 np.asarray(dataset) 的真实读取路径，用调用计数验证懒加载。
    import pytest

    monkeypatch = pytest.MonkeyPatch()
    monkeypatch.setattr(h5py.Dataset, "__array__", tracked_array)
    try:
        mat_file = reader.read(path)
        assert mat_file.format == "hdf5"
        assert reads == []
        assert all(not variable.is_loaded for variable in mat_file.variables)
        assert mat_file.nbytes == 0

        hsi = mat_file.get_variable("HSI")
        data = hsi.data
        assert data.shape == (64, 48, 31)
        assert data.dtype == np.float32
        assert reads == ["/HSI"]
        assert mat_file.get_variable("PAN").is_loaded is False

        hsi.release()
        assert not hsi.is_loaded
        _ = hsi.data
        assert reads == ["/HSI", "/HSI"]
    finally:
        monkeypatch.undo()
