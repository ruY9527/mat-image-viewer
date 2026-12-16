# MAT Image Viewer v1.3.0 双端升级 - Evidence

## Stage 1 — 2026-12-14

- 桌面：`python -m pytest -v`，94/94 passed，exit 0（原88项保留，新增6项）。
- Web：`npm run test`，18/18 files、114/114 tests passed，exit 0（原104项保留）。
- Web：`npm run build`，tsc + Vite通过，1618 modules，exit 0。
- 排障：新增真实MainWindow Cine测试后整套Qt teardown曾出现0xC0000409；deselect定位该用例，补`window.deleteLater()`与事件处理后全套exit 0。未删除/跳过最终测试。
- 范围：双端4D NHWC/NCHW、零拷贝帧、全局统计缓存、Frame控件/快捷键、Cine Band/Frame、A/B共帧各自clamp。
- 未覆盖：浏览器/辅助技术人工验证；本阶段仅自动化与构建。
