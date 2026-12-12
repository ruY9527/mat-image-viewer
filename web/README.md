# MAT Image Viewer Web

100% 纯浏览器端的 MATLAB `.mat` 科研图像工作台。文件仅在当前浏览器与 Web Worker 中解析，不上传到服务器；GitHub Pages 只提供静态应用和内置示例。

## 本地开发

需要 Node.js 22.12 或更新版本（与 Vitest 5 和 GitHub Actions 的 Node 22 环境一致）。

```bash
cd web
npm ci
npm run dev
```

## 验证

```bash
npm run test       # Vitest：解析、Python 基准、渲染、LRU、导出
npm run build      # TypeScript + Vite 生产构建
npm run preview    # 生产预览

# 可选：真实浏览器端到端验证（使用系统 Chrome）
$env:PLAYWRIGHT_CHANNEL = "chrome"  # PowerShell；其他系统可省略并使用 Playwright Chromium
npx playwright install chromium     # 未安装浏览器时执行
npm run test:e2e
```

## 部署

根目录 `.github/workflows/deploy-web.yml` 在 `main` 分支的 `web/**` 或工作流变化时运行测试、构建并发布 `web/dist`。Vite 使用 `base: './'`，`public/.nojekyll` 会复制到产物。

仓库 **Settings → Pages** 将 **Build and deployment / Source** 设为 **GitHub Actions**，随后推送 `main` 或在 Actions 中手动运行 **Deploy Web to GitHub Pages**。

## 数据兼容

- MATLAB v5：标准与 Small Data Element、zlib `miCOMPRESSED`、大小端、列优先到行优先、数值矩阵、struct/cell 中的数值字段、复数。
- MATLAB v7.3 / HDF5：h5wasm 按需加载，递归遍历 Group 并跳过 `#refs#` / `#subsystem#`，轴反转后转换到 C Row-Major；每次读取关闭文件并删除 MEMFS 临时文件。
- AUTO/HWC/CHW、逐通道 RGB 归一化、NaN/Inf 安全统计、Resize 原图坐标反算与桌面版语义对齐。
- 对比指标 PSNR / SSIM / RMSE / SAM / ERGAS、直方图 / Gamma / 手动拉伸、ROI 光谱与波长轴识别均实现为纯 TS 核心，并与桌面版共享同一数值语义与对照单测。
- 字符、逻辑、空变量及不可显示的 1D/高维变量会标记为不可显示。

## 操作与内存

- 快捷键：Ctrl/Cmd+O 打开文件、Ctrl/Cmd+Shift+O 打开文件夹、Ctrl/Cmd+S 导出、Ctrl/Cmd+C 复制、F 或 0 适应窗口、1 为 1:1、+/- 缩放、←/→ 切换波段、PgUp/PgDn 切换文件、Space 播放/暂停、Esc 关闭弹窗或清除像素。
- 鼠标：悬停实时更新 Pixel Inspector；左键点击锁定像元；拖动平移、滚轮缩放、双击适应窗口；**右键对该像元取光谱**（面板未开时自动打开并追加采样点，重复像元会提示）；**Shift + 拖拽框选 ROI**，自动追加均值 ±1 std 曲线并在画布叠加矩形。
- 右侧参数面板：256-bin 实时直方图（RGB 叠加、Log Y、拉伸区间标记）、归一化 Min-Max / Percentile / Manual / None、百分位快捷档、Gamma 滑块、RGB 预设、Colorbar。
- 双图对比：工具栏切换「对比模式」，支持并排 / 卷帘 / 残差视图与指标面板；光谱面板支持波长轴下拉及 CSV / SVG / 2x PNG 导出。
- Node 与 CI 环境：h5wasm 在 Node 下使用 NODERAWFS，临时 HDF5 文件写入 `os.tmpdir()` 而非进程根目录，测试结束即 `close()` + `unlink()`。
- 多文件按顺序逐份读取并交给 Worker；文件缓存默认上限 512 MiB，v7.3 的原始 HDF5 与已加载变量都会计入 LRU。
- 批量 ZIP 会逐个转换当前缓存中的文件。大批量输出仍需同时容纳 PNG 与 ZIP 字节，建议分批导出。
