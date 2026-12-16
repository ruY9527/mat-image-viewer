"""可取消、可单测的批量导出核心；图片编码由 GUI 回调负责。"""

from __future__ import annotations

import copy
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import numpy as np

from core.image_processor import ImageProcessor
from core.inset_composer import compose_insets
from models.inset import InsetBox
from models.viewer_settings import ViewerSettings
from utils.image_utils import apply_colormap, to_uint8


@dataclass(frozen=True)
class BatchExportJob:
    path: Path
    variable_name: str | None
    output_dir: Path
    name_template: str = "{file}_{var}_b{band}"
    extension: str = "png"
    band_index: int | None = None
    frame_index: int | None = None
    sequence_dimension: str | None = None


@dataclass
class BatchExportSummary:
    succeeded: list[Path] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)
    failed: list[str] = field(default_factory=list)
    cancelled: bool = False

    @property
    def total(self) -> int:
        return len(self.succeeded) + len(self.skipped) + len(self.failed)


def safe_name(value: object) -> str:
    text = re.sub(r"[<>:\"/\\|?*\x00-\x1f]+", "_", str(value)).strip(" ._")
    return text or "image"


def result_rgb(result, settings: ViewerSettings, insets: list[InsetBox]) -> np.ndarray:
    image = result.image
    rgb = apply_colormap(image, settings.colormap) if np.ndim(image) == 2 else to_uint8(image)
    if insets:
        raw = result.raw_hwc if result.raw_hwc is not None else result.hwc
        rgb = compose_insets(rgb, insets, (raw.shape[1], raw.shape[0]))
    return rgb


def execute_batch(
    jobs: list[BatchExportJob],
    reader,
    settings: ViewerSettings,
    insets: list[InsetBox],
    save_callback: Callable,
    should_cancel: Callable[[], bool] = lambda: False,
    progress: Callable[[int, int, str], None] = lambda *_: None,
) -> BatchExportSummary:
    """逐任务渲染落盘；单文件失败不会中断后续任务。"""
    summary = BatchExportSummary()
    processor = ImageProcessor()
    total = len(jobs)
    for index, job in enumerate(jobs):
        if should_cancel():
            summary.cancelled = True
            break
        label = f"{Path(job.path).name} / {job.variable_name or '自动变量'}"
        progress(index, total, label)
        try:
            mat_file = reader.read(job.path)
            images = mat_file.image_variables()
            if not images:
                summary.skipped.append(f"{label}：无可显示变量")
                continue
            variable = images[0] if job.variable_name is None else next(
                (item for item in images if item.name == job.variable_name), None
            )
            if variable is None:
                if job.sequence_dimension is not None:
                    summary.skipped.append(f"{label}：变量不存在")
                    continue
                variable = images[0]
            local = copy.deepcopy(settings)
            if job.band_index is not None:
                local.band_index = job.band_index
            if job.frame_index is not None:
                local.frame_index = job.frame_index
            if job.sequence_dimension == "Band":
                local.display_mode = "SINGLE_BAND"
            result = processor.render(variable.data, local)
            rgb = result_rgb(result, local, insets)
            names = {
                "file": safe_name(mat_file.path.stem),
                "var": safe_name(variable.name),
                "band": result.band,
                "frame": result.frame,
                "index": index,
            }
            stem = str(job.name_template).format(**names)
            extension = job.extension.lower().lstrip(".")
            if extension == "jpeg":
                extension = "jpg"
            if extension not in {"png", "jpg", "bmp", "tif", "tiff"}:
                raise ValueError(f"不支持的导出格式：{extension}")
            output = Path(job.output_dir) / f"{safe_name(stem)}.{extension}"
            output.parent.mkdir(parents=True, exist_ok=True)
            save_callback(rgb, output, result)
            summary.succeeded.append(output)
        except Exception as exc:
            summary.failed.append(f"{label}：{exc}")
    progress(total if not summary.cancelled else summary.total, total, "已取消" if summary.cancelled else "完成")
    return summary
