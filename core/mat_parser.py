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
        """计算数组统计信息 (min / max / mean / std)"""
        import numpy as np

        arr = np.asarray(data, dtype=np.float64)
        return {
            "min": float(np.min(arr)),
            "max": float(np.max(arr)),
            "mean": float(np.mean(arr)),
            "std": float(np.std(arr)),
        }
