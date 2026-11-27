# MAT Image Viewer Web — 纯前端转换网页版与 GitHub Pages 部署方案

> 目标：在现有仓库的 `web/` 子目录下构建一个**100% 纯浏览器端运行（零后端、零文件上传）**的在线 `.mat` 图像查看与格式转换网页应用，通过 **GitHub Actions + GitHub Pages (`github.io`)** 自动部署，让科研人员打开浏览器即可拖入 `.mat` 文件预览、分析并导出图像。

---

## 1. 产品定位与核心设计原则

### 1.1 与桌面版的关系（互补而非替代）
| 维度 | 网页版（GitHub Pages） | 桌面版（PySide6 `.exe`） |
|---|---|---|
| 使用门槛 | 零安装，打开网址即用（跨 Windows / macOS / Linux） | 需下载 Windows 发行包 |
| 数据隐私 | **100% 本地浏览器内存解析，不上传任何字节到服务器** | 100% 本地运行 |
| 适用体量 | 轻量~中型 `.mat`（推荐 ≤ 300MB），快速预览与格式转换 | 超大高光谱数据集（GB 级）、批量本地目录浏览 |
| 互相导流 | 顶栏提供桌面版 GitHub Release 下载入口；超过 300MB 时提示使用桌面版 | — |

### 1.2 核心设计约束
1. **严格静态部署兼容**：必须完全兼容 GitHub Pages 静态托管——**不依赖后端 API、不依赖 `SharedArrayBuffer`（GitHub Pages 无法配置 COOP/COEP Header）**。
2. **与桌面版架构同源**：延续桌面版的分层思想 `UI (components/) → State/Controller (store/) → Core (core/ + workers/)`，核心算法全部用 TypeScript 编写，不耦合 React 组件。
3. **独立子目录隔离**：所有网页端代码位于 `web/`，不影响根目录 Python 桌面版源码、`requirements.txt` 与 `MATImageViewer.spec`。
4. **首屏秒开**：MAT v5 解析器纯 TS 实现（< 15KB）；体积较大的 HDF5 WASM 引擎（`h5wasm`）采用**动态按需懒加载**，仅在检测到 MATLAB v7.3 文件时加载。

---

## 2. 技术栈选型

```text
构建工具        Vite 6 + TypeScript 5
UI 框架         React 18 + Tailwind CSS 3 + lucide-react
状态管理        Zustand（轻量、适合集中管理 ViewerSettings 与缓存状态）
MAT 解析双引擎
├── v5 / v7.2   自研纯 TypeScript 解析器 + fflate（zlib 解压 & 批量 ZIP 打包）
└── v7.3 (HDF5) h5wasm（单线程 WASM，按需懒加载，兼容 GitHub Pages）
计算与渲染
├── Web Worker  后台解析 .mat、计算统计信息，防主线程假死
├── TypedArray  Float32Array / Float64Array / Uint8ClampedArray
└── Canvas 2D   256 级 LUT Colormap 渲染 + 高性能缩放/平移/像素拾取
光谱可视化      轻量自绘 Canvas 光谱图（支持多点叠加、Hover 读数、导出 PNG/CSV）
自动化测试      Vitest（直接使用仓库 testdata/*.mat 做真实端到端解析测试）
CI/CD 部署      GitHub Actions → GitHub Pages (github.io)
```

---

## 3. 目录结构设计

```text
mat-image-viewer/
├── .github/
│   └── workflows/
│       └── deploy-web.yml          # GitHub Pages 自动构建、测试与部署工作流
├── plan/
│   ├── MAT_Image_Viewer_Vibe_Coding_Plan.md
│   ├── MAT_Image_Viewer_Optimization_and_Extension_Plan.md
│   └── MAT_Image_Viewer_Web_GitHubPages_Plan.md
└── web/
    ├── index.html
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts              # 配置相对 base 路径与 h5wasm 资源处理
    ├── tailwind.config.js
    ├── public/
    │   ├── .nojekyll               # 防止 GitHub Pages Jekyll 忽略特殊文件
    │   └── samples/                # 内置轻量示例 .mat（供访客一键体验）
    │       ├── demo_hwc.mat
    │       ├── demo_chw.mat
    │       └── demo_v73.mat
    ├── src/
    │   ├── main.tsx
    │   ├── App.tsx
    │   ├── index.css
    │   ├── types/
    │   │   ├── mat.ts              # MatFile / MatVariable / ArrayDType 类型定义
    │   │   └── settings.ts         # ViewerSettings（与桌面版字段对齐）
    │   ├── core/                   # 纯 TS 数据处理层（零 React 依赖，可独立单测）
    │   │   ├── matReader.ts        # 统一入口：Magic Bytes 自动路由 v5 vs v7.3
    │   │   ├── matV5Parser.ts      # MATLAB Level 5 (.mat v5~v7.2) 纯 TS 解析器
    │   │   ├── matV73Parser.ts     # MATLAB v7.3 (HDF5) h5wasm 懒加载解析器
    │   │   ├── dimensionDetector.ts# AUTO / HWC / CHW 判断与统一 HWC 视图
    │   │   ├── normalizer.ts       # Min-Max / Percentile(可调) / None + NaN/Inf 安全
    │   │   ├── rgbComposer.ts      # RGB 三波段合成 + 智能默认波段估算
    │   │   ├── colormaps.ts        # 256 级 uint8 LUT（gray/viridis/plasma/inferno/magma/jet）
    │   │   ├── statistics.ts       # 全局 & 单波段 NaN-safe 统计（min/max/mean/std/nanCount）
    │   │   ├── resizer.ts          # Nearest / Bilinear 图像缩放 + 坐标反算
    │   │   ├── imageProcessor.ts   # 统一渲染管线（分阶段缓存，输出 ImageData）
    │   │   └── exporter.ts         # PNG/JPEG/WebP 导出、剪贴板复制、批量 ZIP 打包、CSV 导出
    │   ├── workers/
    │   │   └── matWorker.ts        # Web Worker：后台解析大 .mat 文件（Transferable 传输）
    │   ├── store/
    │   │   └── useViewerStore.ts   # Zustand 状态：文件队列、LRU 缓存、当前变量、ViewerSettings
    │   └── components/
    │       ├── TopBar.tsx          # 打开文件/文件夹、内置示例、保存/批量转换、隐私徽章、桌面版链接
    │       ├── DropZoneOverlay.tsx # 全局拖拽蒙层
    │       ├── FileListPanel.tsx   # 左侧上方：已导入 .mat 文件列表（支持清除/切换）
    │       ├── VariableTreePanel.tsx # 左侧下方：变量树（支持 struct 嵌套与非图像灰显）
    │       ├── ImageCanvas.tsx     # 中间主画布：缩放/平移/双击 Fit/1:1/像素探针/右键光谱/Colorbar
    │       ├── ParameterPanel.tsx  # 右侧上方：维度、显示模式、波段滑块+播放、RGB、归一化、Colormap、Resize
    │       ├── InfoPanel.tsx       # 右侧下方：文件、变量、Shape、维度、dtype、统计信息
    │       ├── SpectrumDrawer.tsx  # 底部/弹窗光谱曲线：多点对比、Hover 读数、导出 CSV/PNG
    │       ├── BatchExportModal.tsx# 批量转换弹窗（多文件/多波段 → ZIP 下载）
    │       └── StatusBar.tsx       # 底部状态栏：Shape/dtype/统计/实时像素坐标与数值/缩放比例
    └── tests/
        ├── matV5Parser.test.ts     # 用真实 demo_hwc.mat / demo_chw.mat 验证
        ├── matV73Parser.test.ts    # 用真实 demo_v73.mat 验证 HDF5 轴反转与变量读取
        ├── normalizer.test.ts      # NaN / Inf / 常量图 / 逐通道 RGB / Percentile 测试
        ├── dimensionDetector.test.ts
        └── imageProcessor.test.ts  # 渲染管线与 Resize 坐标反算测试
```

---

## 4. 核心技术模块详细设计

### 4.1 双引擎 MAT 解析器（`core/matReader.ts`）

#### 格式探测规则
读取 `ArrayBuffer` 前 8 字节：
- 若匹配 HDF5 签名 `[0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]` → 路由至 `matV73Parser.ts`（`h5wasm`）；
- 否则验证 128 字节头部（Byte 124-125 版本号 `0x0100`，Byte 126-127 字节序标志 `'IM'` 小端或 `'MI'` 大端）→ 路由至 `matV5Parser.ts`。

#### 引擎 A：纯 TypeScript MAT v5 解析器（`core/matV5Parser.ts`）
严格遵循 MathWorks《MAT-File Format》Level 5 规范：
1. **头部解析**：跳过 116 字节描述文本 + 8 字节子系统偏移，读取 version 与 endian indicator（动态支持小端/大端 `DataView`）。
2. **顶层 Data Element 循环**：
   - 支持标准 8 字节 Tag 与 Small Data Element（4 字节压缩 Tag，高 2 字节非 0）。
   - 遇到 `miCOMPRESSED (15)` 时，使用 `fflate.unzlibSync()` 解压后递归解析内部元素。
   - 8 字节对齐步进（`offset = (offset + 7) & ~7`）。
3. **`miMATRIX (14)` 矩阵解析**：
   - **Array Flags**：提取 `classType`（`mxDOUBLE`、`mxSINGLE`、`mxINT8`、`mxUINT8`、`mxINT16`、`mxUINT16`、`mxINT32`、`mxUINT32`、`mxINT64`、`mxUINT64`、`mxSTRUCT`、`mxCELL`）以及 `complex` / `logical` 标志位。
   - **Dimensions Array**：读取任意维度数组 `shape: number[]`。
   - **Array Name**：读取变量名（跳过 `__header__` 等元数据）。
   - **数值数据读取与列优先转行优先**：
     - **关键坑点**：MATLAB MAT v5 与 HDF5 一样按 **Fortran 列优先（Column-Major）** 存储！
     - 读取 1D 原始 `TypedArray` 后，必须按 MATLAB 列优先索引映射到标准 C 行优先（Row-Major）布局，使其与 Python `scipy.io.loadmat` 的维度和图像方向 100% 一致：
       - 对于 2D `(H, W)`：MATLAB 第 `i + j * H` 元素 → Row-Major 的 `i * W + j`。
       - 对于 3D `(D0, D1, D2)`：MATLAB 第 `i + j * D0 + k * D0 * D1` → Row-Major 的 `(i * D1 + j) * D2 + k`。
     - 执行 `AUTO_SQUEEZE`：自动移除长度为 1 的冗余维度（保持至少 2D 若原数组为图像）。
   - **Struct / Cell 递归支持**：
     - `mxSTRUCT_CLASS`：解析 field name length、field names 与各字段子矩阵，以 `parent/field` 命名加入变量列表；
     - `mxCELL_CLASS`：解析各单元子矩阵，以 `parent[i]` 命名。
   - **复数支持**：若 `complex` 标志位为 1，同时读取虚部数据并存入 `imag?: Float32Array | Float64Array`，支持默认显示幅值 `sqrt(re^2 + im^2)` 或在面板切换幅值/相位/实部/虚部。

#### 引擎 B：MATLAB v7.3 (HDF5) 解析器（`core/matV73Parser.ts`）
- **按需懒加载**：使用 `const h5wasm = await import('h5wasm')` 动态加载，仅在用户拖入 v7.3 文件时下载 WASM 模块。
- **内存文件系统挂载**：将 `Uint8Array` 写入 `h5wasm.FS.writeFile(virtualPath, bytes)`，用 `new h5wasm.File(virtualPath, 'r')` 打开，解析完毕后必须 `file.close()` 并 `FS.unlink(virtualPath)` 释放 WASM 堆内存（防止重复打开大文件导致内存泄漏！）。
- **递归遍历与轴反转**：
  - 跳过 `#refs#` 与 `#subsystem#` 组；
  - 读取 `Dataset` 的 `shape`、`dtype` 与 `value`；
  - MATLAB v7.3 存入 HDF5 时轴顺序完全反转（与桌面版 `core/mat_reader.py` L83-84 一致），需将维度反转并重排为 Row-Major（即 `reverse(axes)`），随后执行 `AUTO_SQUEEZE`。

---

### 4.2 渲染管线与性能优化（`core/imageProcessor.ts`）

严格避免桌面版早期踩过的坑，从一开始就按最佳实践实现：
1. **统一数据结构**：
   - `MatVariable` 保存 Row-Major 的一维 `TypedArray` + `shape: number[]` + `dtype: string`。
   - `DimensionDetector` 根据 `AUTO / HWC / CHW` 返回逻辑 `(H, W, C)` 与访问步长（无需物理转置拷贝整块 3D 数组！）。
     - 若原布局为 `HWC`：像素 `(y, x, c)` 位于 `((y * W) + x) * C + c`。
     - 若原布局为 `CHW`：像素 `(y, x, c)` 位于 `(c * H + y) * W + x`。
   - **零拷贝优势**：切换 `AUTO / HWC / CHW` 瞬间完成，零内存额外分配！
2. **统计信息缓存**：
   - 仅在切换变量时计算一次全局 NaN-safe 统计，切换波段时仅计算当前 2D 波段统计（耗时 < 1ms）。
3. **RGB 逐通道归一化 & NaN/Inf 安全**：
   - 归一化统一支持 `MIN_MAX` / `PERCENTILE`（支持自定义 `percentileLow` / `percentileHigh`，默认 `2% ~ 98%`）/ `NONE`。
   - RGB 模式下按所选模式**逐通道独立归一化**，关闭归一化时不拉伸；仅归一化一次。
   - 所有统计与分位数计算过滤 `!Number.isFinite(v)`；无效像元渲染为黑色（0）并在信息面板标注 NaN 数量。
4. **256 级 LUT Colormap 渲染**：
   - 预置 `gray / viridis / plasma / inferno / magma / jet` 六种标准 256×3 `Uint8Array` LUT（数值直接对齐 matplotlib）。
   - 单波段直接查表填充 `ImageData.data`（`Uint8ClampedArray`，RGBA），主线程 `ctx.putImageData` 渲染，拖动滑块稳定 60 FPS。
5. **Resize 与坐标反算**：
   - 支持 `nearest` 与 `bilinear`（通过离屏 Canvas `imageSmoothingEnabled` 或纯 JS 双线性插值实现，保证导出所见即所得）。
   - `ImageCanvas` 将鼠标屏幕坐标 → Canvas 显示坐标 → 反算为原始 `(origX, origY)`，确保 Resize 开启时 Pixel Inspector 与光谱曲线完全精准。

---

### 4.3 纯前端转换与导出中心（`core/exporter.ts`）

既然用户强调「**基于纯转换的在线网页**」，导出与格式转换体验要做到极简且强大：
1. **单图所见即所得导出**：
   - 通过 `canvas.toBlob(cb, mimeType, quality)` 导出 `PNG`（无损）、`JPEG`（可调质量）、`WebP`。
   - 自动按桌面版规则生成文件名：`<stem>_<var>_band<N>.png` 或 `<stem>_<var>_RGB_r<R>_g<G>_b<B>.png`。
   - 一键「复制图像到剪贴板」（`navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])`）。
2. **批量转换导出（纯本地 ZIP 打包）**：
   - **模式 A — 批量文件转换**：将左侧已加载的所有 `.mat` 文件（按当前变量匹配规则或首个图像变量 + 当前显示参数）批量渲染为 PNG，用 `fflate.zipSync()` 打包为一个 `.zip` 下载。
   - **模式 B — 全波段切片导出**：将当前 3D 高光谱立方体的指定波段范围（如 Band 0 ~ 30，步长 1）批量导出为 PNG 序列并打包为 `.zip`。
   - 转换过程分帧执行（带进度条与取消按钮），不阻塞页面交互。
3. **光谱数据导出**：
   - 光谱弹窗支持一键导出 `.csv`（含 `band, intensity` 列，多点对比时输出多列）以及导出光谱图 `.png`。

---

### 4.4 界面布局与交互细节

- **主题风格**：简洁现代的深色科研工作台（Dark Mode 为主，深灰画布背景凸显图像细节，可选浅色切换）。
- **四区布局**（对齐桌面版，降低切换成本）：
  - **顶部工具栏**：Logo + 打开文件 / 打开文件夹 / **加载示例数据**下拉菜单 / 导出图片 / 批量转换 / 隐私说明徽章（`100% 本地解析，不上传数据`） / GitHub 与桌面版下载链接。
  - **左侧边栏（可折叠/调宽）**：文件列表 + 变量树（点击即切，自动选中首个可显示图像变量并自动 Fit）。
  - **中间主画布**：
    - 空白初始态为大号拖拽引导区 + 一键体验示例按钮（`demo_hwc.mat`、`demo_chw.mat`、`demo_v73.mat`）；
    - 交互：滚轮以鼠标为中心缩放、左键拖曳平移、双击或按 `0` Fit、按 `1` 1:1 原始像素、鼠标移动实时探针、右键点击弹出/追加像素光谱曲线；
    - 可选叠加 Colorbar（单波段模式）与十字准星标记（光谱采样点）。
  - **右侧控制栏**：Dimension Order（切换自动更新波段上限）、Display Mode、Band 滑块+数字框+自动播放按钮、RGB 选择器（智能默认波段）、Normalization（Min-Max / Percentile + 百分位输入 / None）、Colormap（带渐变条预览）、Resize、InfoPanel（File/Variable/Shape/Layout/dtype/Global & Band Stats）。
  - **快捷键**：`←/→` 切波段、`PgUp/PgDn` 切文件、`0` Fit、`1` 1:1、`Ctrl+S` 导出图片、`Ctrl+C` 复制图像、`Space` 播放/暂停波段动画。
- **配置持久化**：使用 `localStorage` 保存用户的 Colormap、归一化模式、Resize 偏好与侧边栏折叠状态。

---

## 5. GitHub Pages (`github.io`) 部署方案

### 5.1 Vite 配置要点（`web/vite.config.ts`）
```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // 使用相对路径 './'，同时兼容 https://<user>.github.io/<repo>/ 与自定义域名
  base: './',
  plugins: [react()],
  optimizeDeps: {
    // 防止 Vite 预构建破坏 h5wasm 的 WASM 加载路径
    exclude: ['h5wasm'],
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: 'dist',
    target: 'es2020',
  },
});
```

### 5.2 GitHub Actions 自动部署（`.github/workflows/deploy-web.yml`）
- **触发条件**：`push` 到 `main` 分支（`paths: ['web/**', '.github/workflows/deploy-web.yml']`）以及 `workflow_dispatch` 手动触发。
- **执行步骤**：
  1. `actions/checkout@v4`
  2. `actions/setup-node@v4`（Node 20，开启 npm cache）
  3. 在 `web/` 下执行 `npm ci`
  4. 执行 `npm run test`（Vitest 单元测试必须全部通过才允许发布）
  5. 执行 `npm run build`
  6. `actions/configure-pages@v5` + `actions/upload-pages-artifact@v3`（上传 `web/dist`）
  7. `actions/deploy-pages@v4` 发布到 GitHub Pages。
- **仓库一次性配置说明**：部署前只需在 GitHub 仓库 `Settings → Pages → Build and deployment → Source` 选择 **GitHub Actions** 即可生效，无需维护 `gh-pages` 分支。

---

## 6. 分阶段实施里程碑（供 AI Agent 逐步执行）

### Phase W1：项目脚手架 + 双引擎 MAT 解析 + 核心单测
- 初始化 `web/`（Vite + React + TypeScript + Tailwind + Vitest + fflate + h5wasm）。
- 将仓库 `testdata/demo_*.mat` 拷贝到 `web/public/samples/`（用于在线一键示例与测试夹具）。
- 实现 `core/matV5Parser.ts`、`core/matV73Parser.ts`、`core/matReader.ts`、`core/dimensionDetector.ts`、`core/normalizer.ts`、`core/rgbComposer.ts`、`core/colormaps.ts`、`core/statistics.ts`、`core/resizer.ts`、`core/imageProcessor.ts`。
- 编写 Vitest 单元测试，直接读取 `demo_hwc.mat`、`demo_chw.mat`、`demo_v73.mat` 验证：
  - 变量名、Shape、dtype 与 Python `scipy`/`h5py` 结果完全一致；
  - 像素值（含列优先转行优先、HDF5 轴反转）完全一致；
  - `NaN/Inf`、CHW/HWC 切换、RGB 逐通道归一化、Resize 坐标反算全部通过。

### Phase W2：Web Worker + 状态管理 + 完整交互界面
- 实现 `workers/matWorker.ts` 后台解析大文件与进度通知。
- 实现 `store/useViewerStore.ts`（含 LRU 内存缓存限制，默认上限 512MB，防止浏览器标签页 OOM）。
- 完成 `TopBar`、`DropZoneOverlay`、`FileListPanel`、`VariableTreePanel`、`ImageCanvas`（缩放/平移/Fit/1:1/Pixel Inspector/Colorbar）、`ParameterPanel`、`InfoPanel`、`StatusBar`。
- 支持一键加载内置示例 `.mat`、拖拽文件/文件夹、快捷键与 `localStorage` 偏好记忆。

### Phase W3：光谱分析 + 纯前端批量转换导出
- 实现 `SpectrumDrawer.tsx`（右键/点击采样、多点曲线叠加对比、画布标记点、Hover 数值、导出 CSV/PNG）。
- 实现 `core/exporter.ts` 与 `BatchExportModal.tsx`（单图 PNG/JPG/WebP 导出、剪贴板复制、批量文件/多波段 ZIP 打包下载）。
- 实现波段自动播放（Cine Mode）与自定义 Percentile 拉伸。

### Phase W4：GitHub Pages 部署配置与端到端验证
- 添加 `web/public/.nojekyll` 与 `.github/workflows/deploy-web.yml`。
- 本地执行 `npm run test`、`npm run build`、`npm run preview` 完整验证静态产物（重点验证 `h5wasm` 在生产构建 `dist/` 下加载 `demo_v73.mat` 无 404 或 WASM 初始化错误）。
- 在 `web/README.md` 与根目录 `README.md` 中补充在线网页版访问方式与本地开发命令。

---

## 7. 关键风险与规避清单

1. **列优先与轴反转方向错误（最高风险）**：
   - 规避：在 `Vitest` 中用 Python 预先对 `demo_hwc.mat`、`demo_chw.mat`、`demo_v73.mat` 导出若干参考坐标的像素值与统计值（min/max/mean），作为断言基准，保证网页版与桌面版像素级一致。
2. **`h5wasm` 在 Vite 生产构建 + GitHub Pages 子路径下找不到 `.wasm`**：
   - 规避：使用 `base: './'` + `optimizeDeps.exclude: ['h5wasm']`，并在 `npm run build && npm run preview` 下实测加载 `demo_v73.mat`。
3. **浏览器内存溢出（加载多个大 `.mat` 文件）**：
   - 规避：在 `useViewerStore` 中实现按字节数统计的 LRU 淘汰；加载 > 300MB 文件时弹出温和提示（仍允许尝试，但推荐桌面版）；`h5wasm` 读完立即 `close()` + `FS.unlink()`。
4. **中文/特殊文件名与文件夹导入**：
   - 规避：文件列表同时支持 `<input multiple>`、`<input webkitdirectory>` 与拖拽目录遍历（`webkitGetAsEntry`），自动过滤非 `.mat` 文件。
