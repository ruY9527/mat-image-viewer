"""ENVI HDR + 原始二进制高光谱读取器。"""

import re
from pathlib import Path

import numpy as np

from core.readers.base import BaseReader, ReaderError
from models.mat_file import MatFile
from models.mat_variable import MatVariable

_ENVI_DTYPES = {
    1: "u1", 2: "i2", 3: "i4", 4: "f4", 5: "f8",
    6: "c8", 9: "c16", 12: "u2", 13: "u4",
}
_DATA_SUFFIXES = (".raw", ".img", ".dat", "")


def _parse_header(text: str) -> dict[str, str]:
    if not text.lstrip().upper().startswith("ENVI"):
        raise ReaderError("ENVI 头文件缺少 ENVI 标识")
    fields: dict[str, str] = {}
    key = None
    value_parts: list[str] = []
    brace_depth = 0

    def store():
        nonlocal key, value_parts
        if key is not None:
            fields[key] = " ".join(part.strip() for part in value_parts).strip()
        key = None
        value_parts = []

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.upper() == "ENVI" or line.startswith(";"):
            continue
        if key is None:
            if "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip().lower()
            value_parts = [value]
            brace_depth = value.count("{") - value.count("}")
            if brace_depth <= 0:
                store()
        else:
            value_parts.append(line)
            brace_depth += line.count("{") - line.count("}")
            if brace_depth <= 0:
                store()
    store()
    return fields


def _integer(fields: dict[str, str], name: str, default=None) -> int:
    raw = fields.get(name, default)
    try:
        value = int(raw)
    except (TypeError, ValueError) as exc:
        raise ReaderError(f"ENVI 头文件缺少有效字段: {name}") from exc
    if value < 0 or (name in ("samples", "lines", "bands") and value < 1):
        raise ReaderError(f"ENVI 字段必须为正数: {name}")
    return value


def _find_data_file(header_path: Path) -> Path:
    for suffix in _DATA_SUFFIXES:
        candidate = header_path.with_suffix(suffix)
        if candidate.is_file() and candidate != header_path:
            return candidate
    for candidate in sorted(header_path.parent.iterdir()):
        if (
            candidate.is_file()
            and candidate.stem.lower() == header_path.stem.lower()
            and candidate.suffix.lower() in _DATA_SUFFIXES
            and candidate.suffix.lower() != ".hdr"
        ):
            return candidate
    raise ReaderError("请同时提供与 .hdr 同名的 .raw/.img/.dat 或无后缀数据文件")


def _wavelengths(fields: dict[str, str], bands: int) -> np.ndarray | None:
    raw = fields.get("wavelength")
    if raw is None:
        return None
    body = raw.strip().strip("{}").strip()
    try:
        values = np.asarray(
            [float(item) for item in re.split(r"[,;\s]+", body) if item], dtype=np.float64
        )
    except ValueError as exc:
        raise ReaderError("ENVI wavelength 字段包含非数值内容") from exc
    if values.size != bands:
        raise ReaderError(f"ENVI wavelength 数量 {values.size} 与 bands={bands} 不一致")
    return values


class EnviReader(BaseReader):
    extensions = (".hdr",)

    def read(self, path: Path) -> MatFile:
        path = Path(path)
        try:
            fields = _parse_header(path.read_text(encoding="utf-8-sig"))
            samples = _integer(fields, "samples")
            lines = _integer(fields, "lines")
            bands = _integer(fields, "bands")
            type_code = _integer(fields, "data type")
            if type_code not in _ENVI_DTYPES:
                raise ReaderError(f"不支持的 ENVI data type: {type_code}")
            byte_order = _integer(fields, "byte order", 0)
            if byte_order not in (0, 1):
                raise ReaderError(f"不支持的 ENVI byte order: {byte_order}")
            offset = _integer(fields, "header offset", 0)
            interleave = fields.get("interleave", "bsq").strip().lower()
            if interleave not in ("bsq", "bil", "bip"):
                raise ReaderError(f"不支持的 ENVI interleave: {interleave}")
            data_path = _find_data_file(path)
            dtype = np.dtype(_ENVI_DTYPES[type_code]).newbyteorder("<" if byte_order == 0 else ">")
            count = samples * lines * bands
            raw = np.fromfile(data_path, dtype=dtype, count=count, offset=offset)
            if raw.size != count:
                raise ReaderError(
                    f"ENVI 数据长度不足: 需要 {count} 个元素，实际 {raw.size}"
                )
            if interleave == "bsq":
                array = raw.reshape(bands, lines, samples).transpose(1, 2, 0)
            elif interleave == "bil":
                array = raw.reshape(lines, bands, samples).transpose(0, 2, 1)
            else:
                array = raw.reshape(lines, samples, bands)
            variables = [MatVariable(path.stem, np.ascontiguousarray(array))]
            wavelength = _wavelengths(fields, bands)
            if wavelength is not None:
                variables.append(MatVariable("wavelength", wavelength))
            return MatFile(path, variables, format="envi")
        except ReaderError:
            raise
        except (OSError, UnicodeError, ValueError) as exc:
            raise ReaderError(f"无法读取 ENVI 文件 {path.name}: {exc}") from exc
