"""用 matplotlib 生成与桌面版一致的静态 256 级 LUT，不带入网页运行时依赖。"""

from pathlib import Path

import numpy as np
from matplotlib import colormaps

NAMES = ("gray", "viridis", "plasma", "inferno", "magma", "jet", "coolwarm", "RdBu", "seismic")
union = " | ".join(f"'{n}'" for n in NAMES)
arr = ", ".join(f"'{n}'" for n in NAMES)
lines = [
    "/** 由 scripts/generate_colormaps.py 从 matplotlib 生成；禁止手改数值。 */",
    f"export type ColormapName = {union};",
    f"export const COLORMAP_NAMES: ColormapName[] = [{arr}];",
    "const DATA: Record<ColormapName, number[]> = {",
]
for name in NAMES:
    rgb = (colormaps.get_cmap(name)(np.linspace(0.0, 1.0, 256))[:, :3] * 255).astype(np.uint8)
    lines.append(f"  {name}: [")
    for row in rgb:
        lines.append("    " + ",".join(str(int(value)) for value in row) + ",")
    lines.append("  ],")
lines.extend([
    "};",
    "const cache = new Map<ColormapName, Uint8Array>();",
    "export function getColormapLut(name: string): Uint8Array {",
    "  const key: ColormapName = name in DATA ? name as ColormapName : 'gray';",
    "  if (!cache.has(key)) cache.set(key, new Uint8Array(DATA[key]));",
    "  return cache.get(key)!;",
    "}",
    "export function colormapCss(name: string): string {",
    "  const lut = getColormapLut(name);",
    "  const stops = Array.from({ length: 16 }, (_, i) => {",
    "    const p = i * 15 * 3;",
    "    return `rgb(${lut[p]},${lut[p + 1]},${lut[p + 2]}) ${i / 15 * 100}%`;",
    "  });",
    "  return `linear-gradient(90deg, ${stops.join(',')})`;",
    "}",
    "",
])
target = Path(__file__).resolve().parents[1] / "src" / "core" / "colormaps.ts"
target.write_text("\n".join(lines), encoding="utf-8")
print(f"Wrote {target}")
