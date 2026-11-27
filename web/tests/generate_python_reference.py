"""从真实样本生成 Vitest 基准；运行：python tests/generate_python_reference.py。"""

import json
from pathlib import Path

import h5py
import numpy as np
from scipy.io import loadmat

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from core.mat_parser import MatParser  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SAMPLES = ROOT / "testdata"


def sample_points(array):
    shape = array.shape
    coords = [[0] * len(shape), [size // 2 for size in shape], [size - 1 for size in shape]]
    if len(shape) == 3:
        coords.extend([[1, 2, 3], [shape[0] - 1, 1, 2], [2, shape[1] - 2, 1]])
    else:
        coords.extend([[1, 2], [shape[0] - 1, 1]])
    return [
        {"coords": coord, "value": float(array[tuple(coord)])}
        for coord in coords
    ]


def variable_record(name, array):
    return {
        "name": name,
        "shape": list(array.shape),
        "dtype": str(array.dtype),
        "stats": MatParser.statistics(array),
        "samples": sample_points(array),
    }


def read_v5(path):
    raw = loadmat(str(path), squeeze_me=True)
    return [
        variable_record(name, np.asarray(value))
        for name, value in raw.items()
        if not name.startswith("__") and np.issubdtype(np.asarray(value).dtype, np.number)
    ]


def read_v73(path):
    variables = []

    def visit(group, prefix=""):
        for name in group:
            if name in ("#refs#", "#subsystem#"):
                continue
            item = group[name]
            if isinstance(item, h5py.Group):
                visit(item, f"{prefix}{name}/")
            elif isinstance(item, h5py.Dataset) and np.issubdtype(item.dtype, np.number):
                array = np.asarray(item)
                if array.ndim >= 2:
                    array = np.transpose(array, axes=tuple(reversed(range(array.ndim))))
                array = np.squeeze(array)
                variables.append(variable_record(f"{prefix}{name}", array))

    with h5py.File(path, "r") as handle:
        visit(handle)
    return variables


def main():
    documents = []
    for name in ("demo_hwc.mat", "demo_chw.mat", "demo_v73.mat"):
        path = SAMPLES / name
        variables = read_v73(path) if name == "demo_v73.mat" else read_v5(path)
        documents.append({
            "file": name,
            "format": "v7.3" if name == "demo_v73.mat" else "v5",
            "variables": variables,
        })
    target = Path(__file__).with_name("python_reference.json")
    target.write_text(json.dumps(documents, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {target}")


if __name__ == "__main__":
    main()
