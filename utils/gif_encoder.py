"""无 Qt、无第三方依赖的轻量 GIF89a 编码与角标工具。"""

from __future__ import annotations

from pathlib import Path

import numpy as np


def _as_uint8_frames(frames) -> list[np.ndarray]:
    result = []
    shape = None
    for frame in frames:
        array = np.asarray(frame)
        if array.ndim == 2:
            array = np.repeat(array[:, :, None], 3, axis=2)
        if array.ndim != 3 or array.shape[2] < 3 or array.shape[0] == 0 or array.shape[1] == 0:
            raise ValueError("GIF 帧必须为非空 (H, W) 或 (H, W, 3) 图像")
        array = np.nan_to_num(array[:, :, :3], nan=0, posinf=255, neginf=0)
        array = np.clip(array, 0, 255).astype(np.uint8)
        if shape is None:
            shape = array.shape
        elif array.shape != shape:
            raise ValueError("GIF 所有帧的尺寸必须一致")
        result.append(array)
    if not result:
        raise ValueError("GIF 至少需要一帧")
    return result


def _palette_and_indices(frames: list[np.ndarray]):
    stacked = np.stack(frames)
    gray = bool(np.all(stacked[:, :, :, 0] == stacked[:, :, :, 1]) and
                np.all(stacked[:, :, :, 1] == stacked[:, :, :, 2]))
    if gray:
        palette = np.repeat(np.arange(256, dtype=np.uint8)[:, None], 3, axis=1)
        indices = stacked[:, :, :, 0].copy()
        return palette, indices
    levels = np.arange(0, 256, 51, dtype=np.uint8)
    cube = np.asarray([(r, g, b) for r in levels for g in levels for b in levels], dtype=np.uint8)
    grays = np.rint(np.linspace(0, 255, 40)).astype(np.uint8)
    palette = np.concatenate((cube, np.repeat(grays[:, None], 3, axis=1)), axis=0)
    rounded = (stacked.astype(np.uint16) + 25) // 51
    indices = (rounded[:, :, :, 0] * 36 + rounded[:, :, :, 1] * 6 + rounded[:, :, :, 2]).astype(np.uint8)
    exact_gray = (stacked[:, :, :, 0] == stacked[:, :, :, 1]) & (stacked[:, :, :, 1] == stacked[:, :, :, 2])
    gray_index = 216 + np.rint(stacked[:, :, :, 0].astype(np.float64) * 39 / 255).astype(np.uint8)
    indices[exact_gray] = gray_index[exact_gray]
    return palette, indices


def _lzw_9bit(indices: np.ndarray) -> bytes:
    """GIF LZW；在码表接近 9-bit 上限前 Clear，避免不必要的码宽跳变。"""
    clear, end = 256, 257
    table = {(value,): value for value in range(256)}
    next_code = 258
    codes = [clear]
    flat = indices.reshape(-1).tolist()
    if not flat:
        codes.append(end)
    else:
        current = (flat[0],)
        for value in flat[1:]:
            candidate = current + (value,)
            if candidate in table:
                current = candidate
                continue
            codes.append(table[current])
            if next_code < 500:
                table[candidate] = next_code
                next_code += 1
                current = (value,)
            else:
                codes.append(clear)
                table = {(item,): item for item in range(256)}
                next_code = 258
                current = (value,)
        codes.extend((table[current], end))
    bits = bytearray()
    accumulator = 0
    bit_count = 0
    for code in codes:
        accumulator |= int(code) << bit_count
        bit_count += 9
        while bit_count >= 8:
            bits.append(accumulator & 0xFF)
            accumulator >>= 8
            bit_count -= 8
    if bit_count:
        bits.append(accumulator & 0xFF)
    blocks = bytearray()
    for start in range(0, len(bits), 255):
        block = bits[start:start + 255]
        blocks.append(len(block))
        blocks.extend(block)
    blocks.append(0)
    return bytes(blocks)


def encode_gif(frames, fps: float = 8.0, loop: int = 0) -> bytes:
    """编码灰度/RGB 帧序列，包含 Netscape 2.0 循环扩展与 GIF LZW。"""
    images = _as_uint8_frames(frames)
    height, width = images[0].shape[:2]
    if width > 65535 or height > 65535:
        raise ValueError("GIF 尺寸不能超过 65535×65535")
    fps = float(fps) if np.isfinite(fps) else 8.0
    delay = max(2, int(round(100.0 / min(20.0, max(2.0, fps)))))
    palette, all_indices = _palette_and_indices(images)
    output = bytearray(b"GIF89a")
    output.extend(int(width).to_bytes(2, "little"))
    output.extend(int(height).to_bytes(2, "little"))
    output.extend((0xF7, 0, 0))
    output.extend(palette.tobytes())
    output.extend(b"\x21\xFF\x0BNETSCAPE2.0\x03\x01")
    output.extend(max(0, int(loop)).to_bytes(2, "little"))
    output.append(0)
    for indices in all_indices:
        output.extend((0x21, 0xF9, 0x04, 0x04))
        output.extend(delay.to_bytes(2, "little"))
        output.extend((0, 0))
        output.append(0x2C)
        output.extend((0).to_bytes(2, "little"))
        output.extend((0).to_bytes(2, "little"))
        output.extend(width.to_bytes(2, "little"))
        output.extend(height.to_bytes(2, "little"))
        output.append(0)
        output.append(8)
        output.extend(_lzw_9bit(indices))
    output.append(0x3B)
    return bytes(output)


def save_gif(path: str | Path, frames, fps: float = 8.0, loop: int = 0) -> Path:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(encode_gif(frames, fps=fps, loop=loop))
    return target


_FONT = {
    "0": ("111", "101", "101", "101", "111"), "1": ("010", "110", "010", "010", "111"),
    "2": ("111", "001", "111", "100", "111"), "3": ("111", "001", "111", "001", "111"),
    "4": ("101", "101", "111", "001", "001"), "5": ("111", "100", "111", "001", "111"),
    "6": ("111", "100", "111", "101", "111"), "7": ("111", "001", "010", "010", "010"),
    "8": ("111", "101", "111", "101", "111"), "9": ("111", "101", "111", "001", "111"),
    "A": ("010", "101", "111", "101", "101"), "B": ("110", "101", "110", "101", "110"),
    "D": ("110", "101", "101", "101", "110"), "E": ("111", "100", "110", "100", "111"),
    "F": ("111", "100", "110", "100", "100"), "M": ("101", "111", "111", "101", "101"),
    "N": ("101", "111", "111", "111", "101"), "R": ("110", "101", "110", "101", "101"),
    "/": ("001", "001", "010", "100", "100"), " ": ("000",) * 5,
}


def draw_watermark(rgb: np.ndarray, text: str) -> np.ndarray:
    """用内置 3×5 字体绘制左上角标，输入保持不变。"""
    canvas = np.asarray(rgb, dtype=np.uint8).copy()
    scale = 2 if min(canvas.shape[:2]) >= 120 else 1
    glyph_w, glyph_h = 4 * scale, 5 * scale
    width = min(canvas.shape[1], len(text) * glyph_w + 4 * scale)
    height = min(canvas.shape[0], 9 * scale)
    canvas[:height, :width] = (canvas[:height, :width].astype(np.uint16) // 4).astype(np.uint8)
    x, y = 2 * scale, 2 * scale
    for char in text.upper():
        glyph = _FONT.get(char, _FONT[" "])
        for row, line in enumerate(glyph):
            for col, bit in enumerate(line):
                if bit == "1":
                    ya, yb = y + row * scale, y + (row + 1) * scale
                    xa, xb = x + col * scale, x + (col + 1) * scale
                    if yb <= canvas.shape[0] and xb <= canvas.shape[1]:
                        canvas[ya:yb, xa:xb] = 255
        x += glyph_w
    return canvas
