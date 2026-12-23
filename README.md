# MAT Image Viewer

> 当前版本：**v1.3.0**（桌面版与网页版同步）

科研 `.mat` 图像查看器，提供**桌面版**与**纯浏览器网页版**两套实现：

- **桌面版**：Windows 11 + Python 3.12 + PySide6，可打包为免安装 `MATImageViewer.exe`。
- **网页版**：React + TypeScript，100% 在浏览器本地解析，零后端、零上传，由 GitHub Pages 托管。

打开单个 `.mat` 文件或包含多个 `.mat` 文件的文件夹，解析其中的变量，把二维灰度（PAN）、多光谱（MSI）、高光谱（HSI）数组转换成可视化图像，支持波段切换、RGB 合成、归一化、缩放平移、像素探针与光谱曲线。

在线使用：<https://ruy9527.github.io/mat-image-viewer/>

## 功能特性

### 数据读取

- 打开单个 `.mat` 文件 / 打开 `.mat` 文件夹（可选递归搜索子目录）
- MAT 变量列表，自动过滤 `__header__`、`__version__`、`__globals__` 等元数据
- MATLAB v5：桌面版由 scipy 读取；网页版自行解析，覆盖标准元素与 Small Data Element、zlib `miCOMPRESSED` 压缩、大小端、列优先转行优先、数值矩阵
- MATLAB v7.3（HDF5）：桌面版在 scipy 读取失败时自动回退 h5py；两端都递归遍历 Group 并以完整路径命名变量、跳过 `#refs#`（网页版另跳过 `#subsystem#`），轴反转后转换到 C Row-Major
- 复变量：网页版额外解析 struct/cell 内的数值字段与复数，支持幅值 / 相位 / 实部 / 虚部显示
- shape / dtype / min / max / mean / std 实时显示，NaN 与 Inf 安全统计

### 图像显示

- 二维图像与 HSI / MSI 三维数据显示；struct / cell 内的数值变量递归展开为路径变量
- Dimension Order：`AUTO` / `HWC` / `CHW`（自动判断，可手动覆盖）
- Band 滑块与数字框同步切换波段；桌面版支持 Cine 波段轮播，两端均有 Colorbar
- Single Band / RGB Composite 两种显示模式，RGB 三通道逐通道独立归一化，并提供 Auto / 自然三通道 / BGR / NIR 假彩 / HSI / AVIRIS 等预设（按通道数自动过滤）
- 归一化：Min-Max / Percentile（自定义低/高档位，默认 2%~98%）/ Manual（手动 Min/Max）/ None；Gamma 校正 0.20~3.00；256-bin 实时直方图（RGB 叠加、Log Y、拉伸区间标记）
- Colormap：gray / viridis / plasma / inferno / magma / jet（256 级 LUT，与 matplotlib 一致）
- Resize：任意目标尺寸，nearest / bilinear / bicubic（半像素中心模型）
- 滚轮缩放（桌面版 0.1x ~ 10x，网页版 2% ~ 6400%）、拖动平移、双击 Fit；网页版另支持 `1` 原始尺寸与 `+/-` 缩放

### 交互与分析

- Pixel Inspector：悬停实时显示像元坐标与数值，点击锁定
- 右键点击像元查看光谱曲线（桌面版非模态多曲线窗口，网页版侧栏面板）
- ROI 矩形框选平均光谱（±1 std 阴影带）：桌面版「框选 ROI」工具，网页版 `Shift` + 拖拽；自动识别 `wavelength` / `wl` 等 1D 波长向量并可手动切换，支持波长 / 波段索引轴切换
- 光谱导出：CSV（波长列 + 各曲线均值/标准差）、SVG 矢量图、PNG（网页版 2x DPR，桌面版 300 DPI）
- 双图联动对比：并排 / 卷帘 / 残差热力图，联动缩放平移、共享或独立拉伸，PSNR / SSIM / RMSE / SAM / ERGAS 指标面板（两端语义一致）
- 桌面版：命令行传入 `.mat` 路径 / 目录、窗口拖放打开、QSettings 持久化显示偏好、波段与文件快捷键、`Ctrl+C` 复制当前图像
- 图像导出：桌面版 PNG / JPEG / BMP / TIFF；网页版 PNG / JPEG / WebP / 剪贴板 / 批量 ZIP

## 项目结构

```text
mat-image-viewer/
├── main.py                  # 桌面版入口（含打包后 PATH 收窄保护）
├── config.py                # 全局默认参数
├── requirements.txt         # 运行依赖
├── requirements-dev.txt     # 测试依赖
├── MATImageViewer.spec      # PyInstaller 打包配置
├── app/                     # GUI 层
│   ├── main_window.py
│   ├── controllers/         # 控制器（GUI 与 Core 之间的桥梁）
│   ├── widgets/             # 界面组件
│   ├── dialogs/             # 设置 / 光谱对话框
│   ├── utils/               # Qt 图像转换（QImage / QPixmap）
│   └── workers/             # 后台文件加载线程
├── core/                    # 数据处理层（不依赖 GUI）
│   ├── mat_reader.py        # .mat 读取（scipy + h5py 回退）
│   ├── mat_parser.py        # 变量解析与分块统计
│   ├── dimension_detector.py # AUTO / HWC / CHW 判断
│   ├── image_processor.py   # 统一渲染入口与渲染缓存
│   ├── normalizer.py        # 归一化 / Gamma / 直方图
│   ├── rgb_composer.py      # RGB 合成与预设
│   ├── compare_metrics.py   # PSNR / SSIM / RMSE / SAM / ERGAS
│   └── spectrum_analyzer.py # ROI 光谱 / 波长识别 / CSV 导出
├── models/                  # 数据模型（ViewerSettings、MatFile、MatVariable）
├── utils/                   # 文件 / 图像工具
├── tests/                   # 桌面版 pytest 单元测试
├── web/                     # 网页版（独立 npm 工程）
│   ├── src/core/            # 纯 TS 核心：解析、统计、归一化、对比指标、直方图 / ROI、重采样、导出
│   ├── src/workers/         # Web Worker 解析线程
│   ├── src/store/           # Zustand 状态与字节级 LRU
│   ├── src/components/      # 工作台 UI
│   ├── tests/               # Vitest 单元测试 + Playwright E2E
│   └── public/samples/      # 内置示例数据
├── plan/                    # 设计与优化规划文档
└── .github/workflows/       # GitHub Pages 部署工作流
```

架构分层（桌面版）：`GUI → Controller → Core → NumPy / SciPy / h5py`，
`core/` 与 `models/` 不导入任何 PySide6 模块，运行时显示参数统一由
[`models/viewer_settings.py`](models/viewer_settings.py) 的 `ViewerSettings` 管理。

架构分层（网页版）：`Component → Store → Core (纯 TS) → Web Worker`，
`src/core/` 不依赖 React 与 DOM（Canvas 导出除外）。

## 桌面版快速开始

环境要求：Windows 10 / 11（64 位）、Python 3.12。

```bash
pip install -r requirements.txt
python main.py
```

使用 conda 环境：

```bash
conda activate <你的环境名>
python main.py
```

打包为免安装 exe（PyInstaller）：

```bash
pip install -r requirements.txt
pyinstaller MATImageViewer.spec
```

详见 [使用说明](USAGE.md) 与 [打包编译说明](BUILD.md)。

### 桌面版测试

```bash
pip install -r requirements-dev.txt
python -m pytest -v
```

当前共 88 项用例，覆盖解析、struct/cell 与复数、归一化 / Gamma / 直方图、ROI 光谱、对比指标、维度判断、渲染缓存、文件 LRU、异步加载、去抖、桌面 GUI 与偏好持久化。其中异步加载与 v7.3 懒加载用例读取 `testdata/` 下的样例文件，而该目录不入库，首次运行前请先补齐：

```powershell
New-Item -ItemType Directory -Force testdata | Out-Null
Copy-Item web/public/samples/*.mat testdata/
```

## 网页版快速开始

环境要求：Node.js 22.12 或更新版本（与 Vitest 5 及 CI 的 Node 22 一致）。

```bash
cd web
npm ci
npm run dev
```

常用命令：

```bash
npm run test       # Vitest：解析、Python 基准对照、渲染、LRU、导出、对比指标与 P2 核心（104 项）
npm run build      # TypeScript 类型检查 + Vite 生产构建
npm run preview    # 本地预览生产产物
npm run test:e2e   # Playwright 端到端（需先安装浏览器或使用本机 Chrome）
```

端到端验证若使用系统 Chrome：

```powershell
$env:PLAYWRIGHT_CHANNEL = "chrome"   # PowerShell
npm run test:e2e
```

网页版特性、数据兼容细节、快捷键与内存说明见 [web/README.md](web/README.md)。

## 网页版部署

`.github/workflows/deploy-web.yml` 在 `main` 分支的 `web/**` 或工作流自身变化时运行，
依次执行 `npm ci` → `npm run test` → `npm run build`，并通过 `actions/deploy-pages` 发布 `web/dist`。

首次启用：

1. 打开仓库 **Settings → Pages**；
2. 将 **Build and deployment / Source** 设为 **GitHub Actions**；
3. 推送到 `main`，或在 **Actions** 中手动运行 **Deploy Web to GitHub Pages**；
4. 部署完成后访问 <https://ruy9527.github.io/mat-image-viewer/>。

Vite 使用 `base: './'` 相对路径，`web/public/.nojekyll` 会随产物发布，
因此无需为 GitHub Pages 额外配置子路径或跳过 Jekyll 处理。

## 示例数据

`web/public/samples/` 内置三份样例，网页版工具栏的「内置示例」下拉可直接载入；桌面版开发时把同样三份文件放到仓库根目录的 `testdata/`（该目录在 `.gitignore` 中，不入库）即可用于本地冒烟与 pytest。

| 文件 | 说明 |
|---|---|
| `demo_chw.mat` | v5 格式，`HSI_CHW` 为 `[31, 64, 48]`（CHW） |
| `demo_hwc.mat` | v5 格式，`HSI` 为 `[64, 48, 31]`（HWC），另含 `PAN` 与 `GT` |
| `demo_v73.mat` | v7.3 / HDF5 格式，`HSI` 存储为 `[31, 48, 64]`，反转轴后按 `[64, 48, 31]` 显示；另含 `PAN` |

## 文档

- [使用说明](USAGE.md)
- [打包编译说明](BUILD.md)
- [发布说明](RELEASE_NOTES.md)
- [网页版说明](web/README.md)
- [优化与扩展规划](plan/MAT_Image_Viewer_Optimization_and_Extension_Plan.md)
- [网页版规划](plan/MAT_Image_Viewer_Web_GitHubPages_Plan.md)
