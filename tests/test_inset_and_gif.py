"""v1.3.0 Stage 3：Zoom Inset、GIF89a 与批量导出核心测试。"""

from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from core.batch_export import BatchExportJob, execute_batch
from core.inset_composer import compose_insets, resize_rgb
from core.readers.registry import ReaderRegistry
from models.inset import InsetBox
from models.viewer_settings import ViewerSettings
from utils.gif_encoder import draw_watermark, encode_gif


def _rgb(size=64):
    y, x = np.mgrid[:size, :size]
    return np.stack((x * 3, y * 3, x + y), axis=2).astype(np.uint8)


def test_inset_pixels_input_immutability_and_clamping():
    image = _rgb()
    original = image.copy()
    inset = InsetBox(1, -4, 2, 12, 14, scaleRatio=0.25, borderWidth=1)
    result = compose_insets(image, [inset], (64, 64))
    np.testing.assert_array_equal(image, original)
    assert result.dtype == np.uint8
    np.testing.assert_array_equal(result[2, 0], [239, 68, 68])
    # bottom-right 16×16，外边距 2，小窗从 (46,46) 开始。
    np.testing.assert_array_equal(result[46, 46], [239, 68, 68])
    assert result.shape == original.shape

    tiny = np.full((3, 3, 3), np.nan)
    tiny[0, 0] = np.inf
    safe = compose_insets(tiny, [InsetBox(1, -99, -99, 99, 99)], (3, 3))
    assert safe.shape == (3, 3, 3)
    assert np.isfinite(safe).all()


@pytest.mark.parametrize("corner,expected", [
    ("bottom-right", (46, 46)), ("bottom-left", (46, 2)),
    ("top-right", (2, 46)), ("top-left", (2, 2)),
])
def test_inset_four_corners_and_resize_mapping(corner, expected):
    image = _rgb()
    inset = InsetBox(1, 8, 8, 16, 16, corner=corner, scaleRatio=0.25, borderWidth=1)
    result = compose_insets(image, [inset], (64, 64))
    y, x = expected
    np.testing.assert_array_equal(result[y, x], [239, 68, 68])
    resized = compose_insets(resize_rgb(image, 32, 32), [InsetBox(1, 8, 8, 16, 16)], (128, 128))
    np.testing.assert_array_equal(resized[2, 2], [239, 68, 68])


def test_two_insets_and_interpolation_do_not_share_mutable_pixels():
    image = _rgb(32)
    boxes = [
        InsetBox(1, 1, 1, 8, 8, borderWidth=1, interpolation="nearest"),
        InsetBox(2, 16, 16, 24, 24, corner="bottom-left", borderColor="#22c55e", borderWidth=1, interpolation="bilinear", showConnector=True),
    ]
    result = compose_insets(image, boxes, (32, 32))
    np.testing.assert_array_equal(result[1, 1], [239, 68, 68])
    np.testing.assert_array_equal(result[16, 16], [34, 197, 94])
    assert not np.shares_memory(result, image)


def test_gif89a_gray_and_rgb_are_decodable():
    gray = [np.full((12, 16), index * 40, dtype=np.uint8) for index in range(3)]
    encoded = encode_gif(gray, fps=8)
    assert encoded.startswith(b"GIF89a")
    assert encoded.endswith(b"\x3B")
    assert b"NETSCAPE2.0" in encoded
    with Image.open(__import__("io").BytesIO(encoded)) as gif:
        assert gif.size == (16, 12)
        assert gif.n_frames == 3
        gif.seek(2)
        assert np.asarray(gif.convert("L"))[0, 0] == 80

    rgb = [_rgb(16), np.flipud(_rgb(16))]
    with Image.open(__import__("io").BytesIO(encode_gif(rgb))) as gif:
        assert gif.size == (16, 16)
        assert gif.n_frames == 2


def test_gif_single_frame_watermark_and_invalid_inputs():
    encoded = encode_gif([draw_watermark(_rgb(32), "Band 1 / 2")])
    assert encoded.startswith(b"GIF89a") and encoded[-1] == 0x3B
    with pytest.raises(ValueError, match="至少需要一帧"):
        encode_gif([])
    with pytest.raises(ValueError, match="尺寸必须一致"):
        encode_gif([np.zeros((2, 2)), np.zeros((3, 3))])


def test_batch_variables_band_sequence_naming_and_dimensions(tmp_path):
    cube = np.arange(5 * 6 * 3, dtype=np.float32).reshape(5, 6, 3)
    np.save(tmp_path / "cube.npy", cube)
    np.savez(tmp_path / "multi.npz", first=cube, second=cube[:, :, :2])
    reader = ReaderRegistry()
    jobs = [
        BatchExportJob(tmp_path / "cube.npy", "cube", tmp_path / "out", band_index=band, sequence_dimension="Band")
        for band in range(3)
    ] + [
        BatchExportJob(tmp_path / "multi.npz", name, tmp_path / "out")
        for name in ("first", "second")
    ]
    summary = execute_batch(
        jobs, reader, ViewerSettings(), [],
        lambda rgb, path, result: Image.fromarray(rgb).save(path),
    )
    assert len(summary.succeeded) == 5
    assert not summary.failed and not summary.skipped
    assert sorted(path.name for path in summary.succeeded) == [
        "cube_cube_b0.png", "cube_cube_b1.png", "cube_cube_b2.png",
        "multi_first_b2.png", "multi_second_b1.png",
    ]
    assert Image.open(summary.succeeded[0]).size == (6, 5)


def test_batch_continues_after_damage_and_supports_cancel(tmp_path):
    np.save(tmp_path / "good.npy", np.ones((4, 5), dtype=np.float32))
    (tmp_path / "bad.npy").write_bytes(b"broken")
    jobs = [
        BatchExportJob(tmp_path / "bad.npy", None, tmp_path / "out"),
        BatchExportJob(tmp_path / "good.npy", None, tmp_path / "out"),
    ]
    summary = execute_batch(jobs, ReaderRegistry(), ViewerSettings(), [], lambda rgb, path, result: Image.fromarray(rgb).save(path))
    assert len(summary.failed) == 1 and len(summary.succeeded) == 1

    saved = []
    cancelled = execute_batch(
        [jobs[1], jobs[1]], ReaderRegistry(), ViewerSettings(), [],
        lambda rgb, path, result: saved.append(path),
        should_cancel=lambda: bool(saved),
    )
    assert cancelled.cancelled and len(saved) == 1
