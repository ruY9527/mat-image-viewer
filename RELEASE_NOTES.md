# MAT Image Viewer v1.3.0

第四个正式发布版本 —— 升级为通用科研张量与论文级可视化工作台：新增 4D 张量与多格式 Reader Registry、论文局部放大画中画（Zoom Inset）、批量导出与 GIF 动图导出，以及离散分类图 / 剖面线分析核心与发散色图。

## 本版新增

### 4D 张量与多格式读取（P0）

- 4D 数组支持（`NHWC` / `NCHW` / `AUTO` + `Frame / Batch` 滑块与快捷键）
- 双端插件化 Reader Registry：支持 `.mat` / `.npy` / `.npz` / `.h5` / `.hdf5` / `.tif` / `.tiff` / ENVI `.hdr`

### 论文局部放大框、批量导出与 GIF（P1）

- Zoom Inset 局部放大画中画（最多 2 个，原图坐标映射，支持对比模式 A/B 同步与导出）
- 桌面版批量导出对话框（`Ctrl+Shift+S`，支持全部变量 / 全部文件 / 波段序列 / 帧序列，后台异步可取消）
- 双端零重型依赖 GIF89a 动图导出（支持波段/帧维度、FPS/步长/最大边长与角标水印）

### 分类图、剖面线与发散色图（P2）

- 离散分类图核心（`tab20` 扩展 40 色离散表、0 背景置黑、类别分布与 OA / AA / Kappa / 错误掩膜）
- 剖面线采样与 CSV 导出核心（双线性 / 最近邻插值、越界安全 clamp）
- 新增发散色图：`coolwarm` / `RdBu` / `seismic`（双端 256 级 LUT 与 matplotlib 一致）

### 说明

- 分类图与剖面线交互面板可在后续小版本继续接入 UI，本版核心层与单测均已就绪并通过。

---

# MAT Image Viewer v1.2.0

第三个正式发布版本 —— 桌面版与网页版能力全面对齐，新增双图联动对比、交互式直方图 / 手动拉伸与 ROI 光谱分析。

- 在线使用：<https://ruy9527.github.io/mat-image-viewer/>
- 系统要求：Windows 10 / 11（64 位）；网页版需 Chrome / Edge / Firefox 等现代浏览器

## 下载与使用

| 文件 | 说明 |
|---|---|
| `MATImageViewer-v1.2.0-win64.zip` | Windows 11 x64 绿色版，解压后双击 `MATImageViewer.exe` 即可运行，无需安装 Python |

## 本版新增

### 桌面版能力对齐（P1）

- 支持命令行传入 `.mat` 文件 / 文件夹并自动打开，窗口拖放打开
- 显示偏好由 QSettings 持久化，设置对话框增加「恢复默认设置」
- 高频快捷键：`←/→` 或 `[` / `]` 切波段、`PgUp/PgDn` 切文件、`Space` Cine 播放、`Ctrl+C` 复制图像（含 Colorbar）
- `struct` / `cell` 数值变量递归展开为路径变量；复数支持 MAGNITUDE / LOG_MAGNITUDE / PHASE / REAL / IMAG 投影
- Colorbar、Cine 波段轮播、非模态多点光谱窗口

### 双图联动对比（P0）

- 并排 / 卷帘 / 残差热力图三种模式，联动缩放与平移、共享或独立拉伸
- PSNR / SSIM / RMSE / MAE / SAM / ERGAS 指标面板；双端纯计算层与对照单测确保数值语义一致
- 支持交换 A/B 源，形状不匹配与非有限值安全降级

### 直方图增强与 ROI 光谱（P2）

- 256-bin 实时直方图（单波段或 RGB 三通道叠加、Log Y、拉伸区间红线）
- 归一化新增 `MANUAL` 模式与手动 Min/Max、自定义百分位与快捷档、Gamma 0.20~3.00、RGB 波段预设
- ROI 矩形框选平均光谱 ±1 std 阴影带；自动识别 `wavelength` / `wl` 等 1D 波长向量并支持手动切换
- 光谱结果导出 CSV（含波长列与标准差列）、SVG（矢量）、PNG（网页版 2x DPR / 桌面版 300 DPI）
- 桌面版新增「框选 ROI」工具，网页版支持 `Shift` + 拖拽框选并在画布叠加矩形

### 兼容与安全

- 全部新增计算对 `NaN` / `±Inf`、常量图、反向/越界 ROI 安全；无新增重型依赖
- `core/`、`models/`、`utils/` 与 `web/src/core/` 继续保持纯计算层，不依赖 GUI / React；Qt 图像转换下沉到 `app/utils/qt_image.py`
- PyInstaller spec 在保留 DLL 过滤逻辑的前提下排除环境中多余 Qt 绑定，避免多套 Qt 同时被收集导致打包中断；修正 ICU 过滤：保留 Qt6Core 实际依赖的 `icu*73.dll`，仅排除会遮蔽系统 API 的无后缀 DLL
- 验收：`python -m pytest -v` 88 项通过；`cd web && npm run test && npm run build` 104 项通过且构建成功

---

# MAT Image Viewer v1.1.0

第二个正式发布版本 —— 在 v1.0.0 桌面版基础上，新增**纯浏览器网页版**，并对解析、
显示与交互链路做了一轮缺陷修复与性能优化。

- 在线使用：<https://ruy9527.github.io/mat-image-viewer/>
- 系统要求：Windows 10 / 11（64 位）；网页版需 Chrome / Edge / Firefox 等现代浏览器

## 下载与使用

| 文件 | 说明 |
|---|---|
| `MATImageViewer-v1.1.0-win64.zip` | Windows 11 x64 绿色版，解压后双击 `MATImageViewer.exe` 即可运行，无需安装 Python |

网页版无需下载，直接访问上方在线地址即可，文件只在本地浏览器内解析，不产生任何上传。

## 本版新增：网页版

### 数据读取
- MATLAB **v5** 自行解析：标准元素与 Small Data Element、zlib `miCOMPRESSED` 压缩、
  大端 / 小端、列优先转行优先
- MATLAB **v7.3（HDF5）** 递归遍历 Group，任意深度的数值数据集都以完整路径作为变量名
- 复数变量支持幅值 / 相位 / 实部 / 虚部显示；`struct` / `cell` 内的数值字段同样可读
- 解析在 Web Worker 中后台执行，界面不阻塞

### 图像显示
- 与桌面版一致的维度判断（AUTO / HWC / CHW）、Single Band 与 RGB Composite
- 归一化 Min-Max / Percentile / None，RGB 三通道**逐通道独立归一化**
- Colormap：gray / viridis / plasma / inferno / magma / jet
- Resize 采用半像素中心模型，缩小显示时坐标反算仍精确对应原始像素
- 缩放范围 2% ~ 6400%，缩小时抗锯齿、放大时保持像素锐利

### 交互与分析
- Pixel Inspector 悬停实时更新，RGB 模式通道标签显示为 `R[n]` / `G[n]` / `B[n]`
- 右键点击画布直接追加光谱采样点，支持多点光谱对比
- Cine 循环播放波段、Colorbar 展示归一化区间
- 快捷键：`Ctrl+O` 打开、`Ctrl+Shift+O` 文件夹、`F` / `0` 适应窗口、`1` 实际像素、
  `+` / `-` 缩放、`←` / `→` 切换波段、`PgUp` / `PgDn` 切换文件、`空格` Cine、
  `Ctrl+S` 导出、`Ctrl+C` 复制、`Esc` 取消

### 导出
- PNG / JPEG / WebP 单图导出、系统剪贴板复制
- 多变量批量 ZIP 打包导出

### 内存管理
- 字节级 LRU 缓存（默认 512 MiB），v7.3 文件按原始字节计入常驻
- 多文件读取按序逐份进行，不会一次性把所有文件读入内存
- 单个文件超过 300 MB 时提示改用桌面版

## 本版修复

### 桌面版
- 解析 / 归一化 / 渲染链路边界加固：`NaN` / `Inf` 安全统计、极值稳定、
  CHW / HWC 切换不再残留旧状态
- 图像缓存与统计缓存一致性修正，文件 LRU 命中路径统一
- 补充 pytest 单元测试与性能缓存一致性用例

### 网页版
- 修复 h5wasm 在 Node / CI 环境写入宿主文件系统根目录导致的构建失败，
  改为写入系统临时目录，并保证异常路径下临时文件被清理
- 修复 RGB 三通道数值被误判为复数的问题，复数值改由独立字段展示
- 修复窄波段数据 RGB 三通道被压成同一值时画面退化为灰度的问题，
  改为按通道数自动初始化互不相同的默认波段
- 修复自动适应窗口的竞态：切换文件 / 变量时可靠触发一次 fit，参数微调不再重置视图
- `web/.gitignore` 补充测试产物目录，避免误提交

## 桌面版核心功能（沿用 v1.0.0）

- 打开单个 `.mat` 文件或文件夹批量浏览，支持递归搜索子目录
- 变量树展示 Shape / dtype / 统计量，自动过滤 `__header__` 等 MATLAB 元数据
- 二维灰度（PAN）、多光谱（MSI）、高光谱（HSI）数据可视化
- Band 滑块与数字框同步；RGB Composite 自选三个波段合成
- 归一化 Min-Max / Percentile（2%~98%）/ None，六种 Colormap，三种 Resize 插值
- 滚轮缩放（0.1x ~ 10x）、拖动平移、双击 Fit
- Pixel Inspector 实时像素值，右键弹出光谱曲线
- 保存图片（`Ctrl+S`）：PNG / JPG / BMP / TIFF，所见即所得

## 技术栈

- 桌面版：Python 3.12.14 · PySide6 · NumPy · SciPy · h5py · Matplotlib · OpenCV · PyInstaller
- 网页版：React 18 · TypeScript · Vite · Zustand · h5wasm · fflate

桌面版架构分层 `GUI → Controller → Core`，网页版 `Component → Store → Core → Web Worker`；
两端动态显示参数分别由 `ViewerSettings` 与 `settings` 状态统一管理。

## 源码运行

桌面版：

```bash
pip install -r requirements.txt
python main.py
```

网页版：

```bash
cd web
npm ci
npm run dev
```

详见 [USAGE.md](USAGE.md)（使用说明）、[BUILD.md](BUILD.md)（打包说明）与
[web/README.md](web/README.md)（网页版说明）。

---

# MAT Image Viewer v1.0.0

首个正式发布版本 —— 运行在 Windows 11 上的科研 `.mat` 图像查看桌面应用。
打开 `.mat` 文件即可快速判断其中存储的图像内容，无需编写任何代码。

## 下载与使用

| 文件 | 说明 |
|---|---|
| `MATImageViewer-v1.0.0-win64.zip` | Windows 11 x64 绿色版，解压后双击 `MATImageViewer.exe` 即可运行，无需安装 Python |

- 系统要求：Windows 10 / 11（64 位）
- 无需 Python 环境、无需安装 MATLAB

## 核心功能

### 文件与变量
- 打开单个 `.mat` 文件，或打开文件夹批量浏览（支持递归搜索子目录）
- 变量树展示所有数值变量及其 Shape，自动过滤 `__header__` 等 MATLAB 元数据
- 支持 MATLAB **v7.3（HDF5）** 格式，scipy 读取失败时自动回退 h5py

### 图像显示
- 二维灰度（PAN）、多光谱（MSI）、高光谱（HSI）数据可视化
- **维度模式**：AUTO 自动判断 HWC / CHW，可手动覆盖
- **Single Band**：Band 滑块 + 数字框同步，拖动实时切换波段
- **RGB Composite**：自选 R/G/B 三个波段合成彩色图像

### 图像增强
- 归一化：Min-Max / Percentile（2%~98% 截断，抑制异常极值）/ None
- Colormap：gray / viridis / plasma / inferno / magma / jet
- Resize：任意目标尺寸，nearest / bilinear / bicubic 插值（OpenCV）

### 交互与分析
- 滚轮缩放（0.1x ~ 10x）、左键拖动平移、双击 Fit 适应窗口
- Pixel Inspector：鼠标移动实时显示像素坐标与数值（HSI 含 Band）
- 右键点击像素弹出**光谱曲线**（多波段数据）
- 信息面板：文件、变量、Shape、维度布局、dtype、Min / Max / Mean / Std

### 图片导出
- 工具栏「保存图片」（Ctrl+S），所见即所得——当前所有显示参数生效
- 支持 PNG / JPG / BMP / TIFF，默认文件名自动携带变量与波段信息

## 技术栈

Python 3.12.14 · PySide6 · NumPy · SciPy · h5py · Matplotlib · OpenCV · PyInstaller

架构分层：`GUI → Controller → Core`，动态参数统一由 `ViewerSettings` 管理。

## 源码运行

```bash
pip install -r requirements.txt
python main.py
```

详见仓库中的 [USAGE.md](USAGE.md)（使用说明）与 [BUILD.md](BUILD.md)（打包说明）。
