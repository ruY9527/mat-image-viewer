"""统一数据文件模型（MAT、NumPy、HDF5、TIFF、ENVI）。"""

from dataclasses import dataclass, field
from pathlib import Path

from models.mat_variable import MatVariable


@dataclass
class MatFile:
    path: Path
    variables: list = field(default_factory=list)
    # scipy=MAT v7.2 及以下；hdf5=MAT v7.3；其余为通用格式标识。
    format: str = "scipy"

    @property
    def name(self) -> str:
        return self.path.name

    def variable_names(self) -> list:
        return [v.name for v in self.variables]

    def get_variable(self, name: str) -> MatVariable:
        for var in self.variables:
            if var.name == name:
                return var
        raise KeyError(f"变量不存在: {name}")

    def image_variables(self) -> list:
        """仅返回可作为图像显示的二维/三维/四维变量。"""
        return [v for v in self.variables if v.is_image_like]

    @property
    def nbytes(self) -> int:
        """当前实际加载到内存的数据字节数。"""
        return sum(variable.nbytes for variable in self.variables)

    def release(self):
        """释放可重新加载的懒数据，供文件 LRU 淘汰时调用。"""
        for variable in self.variables:
            variable.release()
