"""MAT 变量解析辅助

从 MatFile 中提取变量摘要信息，供 GUI 变量树展示。
"""

from models.mat_file import MatFile


class MatParser:
    """解析 MatFile，生成 GUI 展示所需的变量摘要"""

    @staticmethod
    def summarize(mat_file: MatFile) -> list:
        """返回 [(name, shape, dtype, ndim), ...]"""
        summary = []
        for var in mat_file.variables:
            summary.append(
                {
                    "name": var.name,
                    "shape": var.shape,
                    "dtype": var.dtype,
                    "ndim": var.ndim,
                    "image_like": var.is_image_like,
                }
            )
        return summary

    @staticmethod
    def statistics(data) -> dict:
        """分块计算有限像元统计，临时副本不超过单个块。

        均值与标准差采用动态尺度归一化和可合并的 Welford 形式，避免
        大数求和、平方和溢出及灾难性抵消。空数组或全 NaN/Inf 数组返回 NaN。
        """
        import math

        import numpy as np

        import config

        arr = np.asarray(data)
        count = 0
        mean = 0.0
        m2 = 0.0
        scale = 0.0
        minimum = math.inf
        maximum = -math.inf
        chunk_size = max(1, int(config.STATS_CHUNK_SIZE))

        for start in range(0, arr.size, chunk_size):
            chunk = arr.flat[start : start + chunk_size]
            finite = chunk[np.isfinite(chunk)]
            if np.iscomplexobj(finite):
                finite = finite.real
            # 仅复制当前块，避免 float32 在平方时差值溢出
            finite = finite.astype(np.float64, copy=False)
            block_count = int(finite.size)
            if block_count == 0:
                continue
            block_minimum = float(np.min(finite))
            block_maximum = float(np.max(finite))
            minimum = min(minimum, block_minimum)
            maximum = max(maximum, block_maximum)

            # 先将各块缩放到约 [-1, 1]，再求均值与平方和；scale 增大时
            # 同步缩放已有统计，保证跨块合并仍处于同一坐标系。
            block_scale = max(abs(block_minimum), abs(block_maximum))
            new_scale = max(scale, block_scale)
            if new_scale == 0.0:
                new_scale = 1.0  # 全零块可安全使用单位尺度
            if scale == 0.0:
                scale = new_scale
            elif new_scale != scale:
                ratio = scale / new_scale
                mean *= ratio
                m2 *= ratio * ratio
                scale = new_scale

            scaled = finite / scale
            block_mean = float(np.mean(scaled, dtype=np.float64))
            block_m2 = float(
                np.sum((scaled - block_mean) ** 2, dtype=np.float64)
            )
            new_count = count + block_count
            delta = block_mean - mean
            if count:
                mean += delta * block_count / new_count
                m2 += block_m2 + delta * delta * count * block_count / new_count
            else:
                mean = block_mean
                m2 = block_m2
            count = new_count

        if count == 0:
            return {key: float("nan") for key in ("min", "max", "mean", "std")}
        return {
            "min": minimum,
            "max": maximum,
            "mean": mean * scale,
            "std": math.sqrt(max(0.0, m2 / count)) * scale,
        }
