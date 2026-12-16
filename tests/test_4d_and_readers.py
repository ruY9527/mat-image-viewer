"""v1.3.0 Stage 1：4D 布局、切帧、缓存与 Cine 对照测试。"""

from pathlib import Path

import numpy as np
import pytest

from app.controllers.compare_controller import CompareController
from app.controllers.image_controller import ImageController
from app.widgets.parameter_panel import ParameterPanel
from core.dimension_detector import DimensionDetector, DimensionError
from core.image_processor import ImageProcessor
from models.mat_file import MatFile
from models.mat_variable import MatVariable
from models.viewer_settings import ViewerSettings


def _nhwc():
    return np.arange(3 * 4 * 5 * 2, dtype=np.float32).reshape(3, 4, 5, 2)


def test_4d_layout_detection_and_zero_copy_frame_views():
    detector = DimensionDetector()
    data = _nhwc()
    nchw = data.transpose(0, 3, 1, 2)

    assert detector.detect(data.shape, "HWC") == "NHWC"
    assert detector.detect(nchw.shape, "CHW") == "NCHW"
    assert detector.detect(data.shape, "AUTO") == "NHWC"
    assert detector.detect(nchw.shape, "AUTO") == "NCHW"
    assert detector.frame_count(data.shape) == 3
    assert detector.channel_count(data.shape, "HWC") == 2
    assert detector.channel_count(nchw.shape, "CHW") == 2

    hwc, layout = detector.to_hwc(data, "HWC", frame_index=1)
    assert layout == "NHWC"
    assert np.shares_memory(hwc, data)
    np.testing.assert_array_equal(hwc, data[1])

    chw_frame, layout = detector.to_hwc(nchw, "CHW", frame_index=1)
    assert layout == "NCHW"
    assert np.shares_memory(chw_frame, nchw)
    np.testing.assert_array_equal(chw_frame, data[1])


def test_4d_frame_clamping_singleton_squeeze_and_invalid_rank():
    detector = DimensionDetector()
    data = _nhwc()
    low, _ = detector.to_hwc(data, "HWC", frame_index=-20)
    high, _ = detector.to_hwc(data, "HWC", frame_index=999)
    np.testing.assert_array_equal(low, data[0])
    np.testing.assert_array_equal(high, data[-1])

    settings = ViewerSettings(dimension_mode="HWC", normalize=False)
    result = ImageProcessor().render(data[:1], settings)
    assert result.frames == 1
    assert result.layout == "HWC"
    with pytest.raises(DimensionError):
        detector.detect((2, 2, 2, 2, 2))


def test_4d_render_uses_current_frame_and_global_stats_without_rescan():
    data = _nhwc()
    settings = ViewerSettings(dimension_mode="HWC", normalize=False)
    processor = ImageProcessor()
    calls = []
    original = processor._statistics

    def spy(values):
        calls.append(tuple(values.shape))
        return original(values)

    processor._statistics = spy
    first = processor.render(data, settings)
    assert first.frame == 0 and first.frames == 3
    assert first.stats["max"] == float(data.max())
    assert first.stats["min"] == float(data.min())

    settings.frame_index = 2
    last = processor.render(data, settings)
    assert last.frame == 2
    np.testing.assert_array_equal(last.hwc, data[2])
    assert last.stats == first.stats
    assert calls == [data.shape]


def test_4d_compare_uses_shared_frame_and_invalidates_metrics():
    a = _nhwc()
    b = a + 10
    settings = ViewerSettings(dimension_mode="HWC", normalize=False)
    primary_processor = ImageProcessor()
    primary_processor.render(a, settings)
    mat_file = MatFile(Path("b.mat"), [MatVariable("cube", b)])
    compare = CompareController(
        settings,
        lambda _path: mat_file,
        lambda: primary_processor.render(a, settings),
    )
    first = compare.select_secondary("b.mat", "cube")
    first_metrics = compare.metrics()
    assert first.frame == 0

    settings.frame_index = 2
    second = compare._ensure_secondary_result()
    second_metrics = compare.metrics()
    assert second.frame == 2
    np.testing.assert_array_equal(second.hwc, b[2])
    assert first_metrics.rmse == 10
    assert second_metrics.rmse == 10


def test_4d_variables_and_frame_controls(qapp):
    variable = MatVariable("batch", _nhwc())
    assert variable.is_image_like
    settings = ViewerSettings(dimension_mode="HWC", normalize=False)
    controller = ImageController(settings)
    controller.set_mat_file(MatFile(Path("a.mat"), [variable]))
    controller.select_variable("batch")
    assert controller.channel_count() == 2
    assert controller.frame_count() == 3

    panel = ParameterPanel(settings)
    panel.update_frame_count(3, reset_frame=True)
    assert panel.frame_group.isVisible() or not panel.frame_group.isHidden()
    assert panel.frame_slider.maximum() == 2
    assert panel.step_frame(1)
    assert settings.frame_index == 1
    panel.step_frame(99)
    assert settings.frame_index == 2
    panel.step_frame(-99)
    assert settings.frame_index == 0
    panel.update_frame_count(1)
    assert panel.frame_group.isHidden()
    assert settings.frame_index == 0


def test_4d_frame_cine_dimension(qapp, monkeypatch, tmp_path):
    from PySide6.QtCore import QSettings
    from app.main_window import MainWindow

    monkeypatch.setattr(
        "app.main_window.QSettings",
        lambda *args, **kwargs: QSettings(
            str(tmp_path / "settings.ini"), QSettings.Format.IniFormat
        ),
    )
    window = MainWindow()
    mat_file = MatFile(Path("batch.mat"), [MatVariable("batch", _nhwc())])
    window._load_request_id += 1
    window._on_file_loaded(window._load_request_id, mat_file)
    window.select_variable("batch")
    window.parameter_panel.combo_cine_dimension.setCurrentText("Frame")
    window.parameter_panel.btn_cine.setChecked(True)
    assert window._cine_timer.isActive()

    previous_band = window.settings.band_index
    window._cine_step()
    assert window.settings.frame_index == 1
    assert window.settings.band_index == previous_band
    window._cine_step()
    assert window.settings.frame_index == 2
    window._cine_step()
    assert window.settings.frame_index == 0
    window.close()
    window.deleteLater()
    qapp.processEvents()


def test_reader_registry_routes_numpy_orders_types_and_lazy_npz(tmp_path):
    import numpy as np

    from core.readers.registry import ReaderRegistry

    registry = ReaderRegistry()
    assert set(registry.supported_extensions()) == {
        ".mat", ".npy", ".npz", ".h5", ".hdf5", ".tif", ".tiff", ".hdr"
    }
    assert "*.npy" in registry.file_dialog_filter()

    source = np.arange(2 * 3 * 4 * 2, dtype=np.float32).reshape(2, 3, 4, 2)
    fortran_path = tmp_path / "fortran.npy"
    np.save(fortran_path, np.asfortranarray(source))
    loaded = registry.read(fortran_path)
    assert loaded.format == "npy"
    np.testing.assert_array_equal(loaded.get_variable("fortran").data, source)

    for dtype in (np.float16, np.complex64):
        path = tmp_path / f"{np.dtype(dtype).name}.npy"
        expected = source.astype(dtype)
        np.save(path, expected)
        np.testing.assert_array_equal(registry.read(path).variables[0].data, expected)

    npz_path = tmp_path / "bundle.npz"
    np.savez_compressed(npz_path, first=source, second=source[0] + 1)
    bundle = registry.read(npz_path)
    assert bundle.format == "npz"
    assert bundle.variable_names() == ["first", "second"]
    assert all(not variable.is_loaded for variable in bundle.variables)
    np.testing.assert_array_equal(bundle.get_variable("second").data, source[0] + 1)
    assert not bundle.get_variable("first").is_loaded


def test_numpy_object_arrays_are_rejected_without_pickle(tmp_path):
    from core.readers.base import ReaderError
    from core.readers.registry import ReaderRegistry

    path = tmp_path / "object.npy"
    np.save(path, np.asarray([{"pixel": 1}], dtype=object), allow_pickle=True)
    with pytest.raises(ReaderError, match="Pickle"):
        ReaderRegistry().read(path)


def test_generic_hdf5_preserves_row_major_and_lazy_loading(tmp_path):
    import h5py

    from core.mat_reader import MatReader
    from core.readers.registry import ReaderRegistry

    source = np.arange(2 * 3 * 4, dtype=np.float32).reshape(2, 3, 4)
    h5_path = tmp_path / "generic.h5"
    mat_path = tmp_path / "matlab.mat"
    for path in (h5_path, mat_path):
        with h5py.File(path, "w") as h5:
            h5.create_dataset("images/train", data=source)

    generic = ReaderRegistry().read(h5_path)
    variable = generic.get_variable("images/train")
    assert generic.format == "h5"
    assert variable.shape == source.shape
    assert not variable.is_loaded
    np.testing.assert_array_equal(variable.data, source)

    matlab = MatReader().read(mat_path)
    matlab_variable = matlab.get_variable("images/train")
    assert matlab_variable.shape == source.shape[::-1]
    np.testing.assert_array_equal(matlab_variable.data, source.transpose(2, 1, 0))


def test_tiff_single_and_multipage_color_and_gray(tmp_path):
    tifffile = pytest.importorskip("tifffile")
    from core.readers.registry import ReaderRegistry

    gray_pages = np.arange(3 * 4 * 5, dtype=np.uint16).reshape(3, 4, 5)
    gray_path = tmp_path / "pages.tif"
    tifffile.imwrite(gray_path, gray_pages, photometric="minisblack")
    gray = ReaderRegistry().read(gray_path).variables[0].data
    assert gray.shape == (4, 5, 3)
    np.testing.assert_array_equal(gray, gray_pages.transpose(1, 2, 0))

    color_source = np.arange(4 * 5 * 3, dtype=np.uint8).reshape(4, 5, 3)
    color_path = tmp_path / "color.tiff"
    tifffile.imwrite(color_path, color_source, photometric="rgb")
    np.testing.assert_array_equal(ReaderRegistry().read(color_path).variables[0].data, color_source)


def _write_envi(path: Path, source: np.ndarray, interleave: str, dtype, byte_order: int):
    if interleave == "bsq":
        raw = source.transpose(2, 0, 1)
    elif interleave == "bil":
        raw = source.transpose(0, 2, 1)
    else:
        raw = source
    raw.astype(dtype).tofile(path.with_suffix(".raw"))
    bands = source.shape[2]
    path.write_text(
        "ENVI\n"
        f"samples = {source.shape[1]}\nlines = {source.shape[0]}\nbands = {bands}\n"
        "header offset = 0\n"
        f"data type = {5 if np.dtype(dtype).kind == 'f' and np.dtype(dtype).itemsize == 8 else 4}\n"
        f"interleave = {interleave}\nbyte order = {byte_order}\n"
        "wavelength = {\n" + ", ".join(str(400 + index * 10) for index in range(bands)) + "}\n",
        encoding="utf-8",
    )


@pytest.mark.parametrize("interleave", ["bsq", "bil", "bip"])
def test_envi_interleaves_and_wavelength(tmp_path, interleave):
    from core.readers.registry import ReaderRegistry

    source = np.arange(2 * 3 * 4, dtype=np.float32).reshape(2, 3, 4)
    header = tmp_path / f"scene_{interleave}.hdr"
    _write_envi(header, source, interleave, np.dtype("<f4"), 0)
    result = ReaderRegistry().read(header)
    assert result.format == "envi"
    np.testing.assert_array_equal(result.variables[0].data, source)
    np.testing.assert_array_equal(result.get_variable("wavelength").data, [400, 410, 420, 430])


@pytest.mark.parametrize(
    "type_code,dtype",
    [(1, "u1"), (2, "i2"), (3, "i4"), (4, "f4"), (5, "f8"), (6, "c8"), (9, "c16"), (12, "u2"), (13, "u4")],
)
def test_envi_data_types_and_big_endian(tmp_path, type_code, dtype):
    from core.readers.registry import ReaderRegistry

    header = tmp_path / f"type_{type_code}.hdr"
    source = np.arange(6).reshape(2, 3, 1)
    source.astype(np.dtype(dtype).newbyteorder(">")).tofile(header.with_suffix(".raw"))
    header.write_text(
        f"ENVI\nsamples=3\nlines=2\nbands=1\ndata type={type_code}\n"
        f"interleave=bip\nbyte order=1\nheader offset=0\n",
        encoding="utf-8",
    )
    actual = ReaderRegistry().read(header).variables[0].data
    np.testing.assert_array_equal(actual, source.astype(dtype))


def test_file_scanning_and_empty_or_missing_envi_errors(tmp_path):
    from app.controllers.file_controller import FileController
    from core.readers.base import ReaderError
    from core.readers.registry import ReaderRegistry
    from utils.file_utils import find_data_files, is_supported_file

    np.save(tmp_path / "image.npy", np.ones((2, 2)))
    (tmp_path / "notes.txt").write_text("ignored", encoding="utf-8")
    assert is_supported_file(tmp_path / "image.npy")
    assert find_data_files(tmp_path) == [tmp_path / "image.npy"]
    controller = FileController()
    assert controller.load(tmp_path / "image.npy").format == "npy"
    assert "*.hdr" in controller.reader.file_dialog_filter()

    header = tmp_path / "missing.hdr"
    header.write_text("ENVI\nsamples=1\nlines=1\nbands=1\ndata type=1\n", encoding="utf-8")
    with pytest.raises(ReaderError, match="同时提供"):
        ReaderRegistry().read(header)
    empty = tmp_path / "empty.npy"
    empty.touch()
    with pytest.raises(ReaderError, match="文件为空"):
        ReaderRegistry().read(empty)
