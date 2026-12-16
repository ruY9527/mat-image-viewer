"""轻量多页 TIFF 读取器：可选 tifffile，现有 OpenCV 兜底。"""

from pathlib import Path

import numpy as np

from core.readers.base import BaseReader, ReaderError
from models.mat_file import MatFile
from models.mat_variable import MatVariable


def _opencv_color_to_rgb(array: np.ndarray) -> np.ndarray:
    if (
        array.ndim == 3
        and array.shape[-1] in (3, 4)
        and array.dtype in (np.uint8, np.uint16)
    ):
        return array[..., [2, 1, 0] + ([3] if array.shape[-1] == 4 else [])]
    return array


def _stack_pages(pages: list[np.ndarray]) -> np.ndarray:
    if not pages:
        raise ReaderError("TIFF 文件不包含图像页")
    if len(pages) == 1:
        return np.asarray(pages[0])
    if all(page.ndim == 2 for page in pages):
        return np.stack(pages, axis=-1)
    return np.stack(pages, axis=0)


class TiffReader(BaseReader):
    extensions = (".tif", ".tiff")

    def read(self, path: Path) -> MatFile:
        path = Path(path)
        try:
            try:
                import tifffile
            except ImportError:
                tifffile = None
            if tifffile is not None:
                with tifffile.TiffFile(str(path)) as tiff:
                    array = _stack_pages([page.asarray() for page in tiff.pages])
            else:
                import cv2

                ok, pages = cv2.imreadmulti(str(path), flags=cv2.IMREAD_UNCHANGED)
                if not ok:
                    raise ReaderError(f"OpenCV 无法解码 TIFF 文件: {path.name}")
                array = _stack_pages([_opencv_color_to_rgb(page) for page in pages])
        except ReaderError:
            raise
        except Exception as exc:
            raise ReaderError(f"无法读取 TIFF 文件 {path.name}: {exc}") from exc
        if array.size == 0:
            raise ReaderError(f"TIFF 图像为空: {path.name}")
        return MatFile(path, [MatVariable(path.stem, array)], format="tiff")
