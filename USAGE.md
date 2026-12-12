# MAT Image Viewer 使用说明

## 1. 环境要求

- Windows 11
- Python 3.12.14（推荐使用 conda 环境）

## 2. 安装与启动

### 方式一：从源码运行

```bash
# 安装依赖
pip install -r requirements.txt

# 启动
python main.py

# 启动时直接打开指定文件 / 文件夹（可传多个，Qt 自身参数会被忽略）
python main.py demo.mat another.mat
python main.py ./testdata
```

使用 conda 环境（例如 mosai312）：

```bash
conda activate mosai312
python main.py
```

### 方式二：运行打包好的 exe

直接双击 `MATImageViewer.exe`（打包方法见 [BUILD.md](BUILD.md)）。

## 3. 界面布局

```text
┌───────────────────────────────────────────────────────────────┐
│ 工具栏: 打开文件  打开文件夹  保存图片  Fit  对比模式  设置       │
├───────────────┬───────────────────────────────┬───────────────┤
│ MAT 文件列表   │                               │ 参数面板       │
│               │                               │  Dimension    │
│               │                               │  Display Mode │
│───────────────│         图像显示区             │  Band         │
│ MAT 变量树     │                               │  RGB Composite│
│               │                               │  Normalization│
│               │                               │  Colormap     │
│               │                               │  直方图/Gamma  │
│               │                               │  Resize       │
│               │                               │───────────────│
│               │                               │ 信息面板/对比面板│
├───────────────┴───────────────────────────────┴───────────────┤
│ 状态栏: Shape | dtype | Min | Max | Band / 像素值              │
└───────────────────────────────────────────────────────────────┘
```

## 4. 基本操作

### 4.1 打开数据

- **打开文件**（Ctrl+O）：选择单个 `.mat` 文件，立即读取解析。
- **打开文件夹**（Ctrl+Shift+O）：选择文件夹，自动搜索其中的 `.mat`
  文件并填入左侧列表，点击列表项即加载。
- 支持把 `.mat` 文件或文件夹直接拖到窗口打开；也可在命令行传入文件路径，启动时自动载入。
- 在「设置」对话框中可修改默认路径、开启**递归搜索子目录**并恢复默认设置。
- 常用显示偏好（维度、归一化、百分位、Gamma、手动区间、Colormap、Colorbar、复数投影）由 QSettings 自动保存。

### 4.2 选择变量

左下角的变量树显示 MAT 文件中的所有数值变量及其 Shape，
点击变量（如 `HSI` / `PAN` / `GT` / `Mosaic`）中间区域立即显示图像。
非二维/三维的变量会被置灰，不可选择。

### 4.3 参数说明

| 参数 | 说明 |
|---|---|
| Dimension Order | `AUTO` 自动判断 HWC/CHW；判断不准时手动切换 `HWC` / `CHW` |
| Display Mode | `Single Band` 单波段灰度显示；`RGB Composite` 三波段彩色合成 |
| Band | 滑块与数字框同步，拖动实时切换波段 |
| R / G / B Band | RGB 模式下选择三个波段 |
| Normalization | `MIN_MAX` 归一化到 0~1；`PERCENTILE` 自定义低/高百分位（含 1/99、2/98、0.5/99.5 快捷档）；`MANUAL` 按手动 Min/Max 截断拉伸；`NONE` 不归一化 |
| 直方图与增强 | 当前波段 256-bin 直方图（RGB 三条叠加、Log Y 切换、拉伸区间红线）；Gamma 0.20~3.00，可一键重置为 1.00；「从当前波段自动填充」把观测最小/最大值写入手动区间 |
| RGB Preset | Auto（3 波段取 0/1/2，多波段取 65%/40%/15%）、自然三通道、BGR、NIR 假彩、31 波段 HSI 真彩、224 波段 AVIRIS 真彩/假彩；按通道数自动过滤 |
| Colormap | 单波段伪彩色：gray / viridis / plasma / inferno / magma / jet |
| Colorbar / Cine | 勾选 Colorbar 显示归一化区间；波段 ≥2 时可播放/暂停 Cine 轮播并调节帧率、循环 |
| Resize | 勾选后将图像缩放到指定 Width × Height，插值方式可选 nearest / bilinear / bicubic |

所有参数修改后图像**实时重新渲染**。

### 4.4 图像交互

| 操作 | 效果 |
|---|---|
| 鼠标滚轮 | 缩放图像（0.1x ~ 10x） |
| 左键拖动 | 平移图像 |
| 双击 / 工具栏 Fit（Ctrl+0） | 适应窗口大小 |
| 鼠标移动 | 状态栏显示像素坐标与数值（HSI 含 Band 信息） |
| 右键点击 | 弹出该像素的光谱曲线（多波段数据，非模态窗口可继续右键加点） |
| 「框选 ROI」工具 | 在图像上按住左键拖拽矩形，追加 ROI 均值 ±1 std 曲线 |
| Left / Right 或 `[` / `]` | 上/下一波段 |
| PgUp / PgDown | 上/下一个文件 |
| Space / Esc | 播放/停止 Cine 轮播 |
| Ctrl+C | 复制当前图像到剪贴板（含 Colorbar） |

### 4.5 保存图片

点击工具栏「**保存图片**」（Ctrl+S），将当前渲染结果保存为图片文件
（PNG / JPG / BMP / TIFF，按扩展名区分）。

保存内容**所见即所得**——当前调整的所有参数都会生效：
维度模式、波段选择 / RGB 合成、归一化方式、Colormap、Resize。
默认文件名自动包含来源信息，例如
`demo_chw_HSI_CHW_band15.png` 或 `demo_chw_HSI_CHW_RGB_r20_g10_b5.png`。

### 4.6 信息面板

实时显示：文件名、变量名、原始 Shape、维度布局（HWC/CHW）、dtype、
当前 Band、以及 Min / Max / Mean / Std 统计信息。

### 4.7 双图联动对比

点击工具栏「对比模式」（`Shift+C`）进入并排视图，右侧出现对比面板：

- 选择另一个 `.mat` 文件与变量作为 B 图；若当前文件有多个图像变量，会自动选取下一个。
- 三种视图：`SIDE_BY_SIDE` 并排、`SWIPE` 卷帘（拖动分界线）、`DIFF` 残差热力图。
- 勾选共享拉伸可将 A/B 映射到同一灰度区间；残差增益与数据范围可调。
- 指标面板实时计算 RMSE / MAE / PSNR / SSIM / SAM / ERGAS；形状不匹配或全无效值时安全显示 `N/A`。
- 可交换 A/B 源；卷帘模式下移动鼠标同时显示两侧像元值。

### 4.8 光谱与 ROI 分析

右键像元会打开非模态光谱窗口，可连续追加最多 12 条曲线；窗口内可清空、切换物理波长轴、单独删除曲线，并导出：

- **CSV**：`band_index`、可选 `wavelength`、各单点/ROI 均值列与 `*_std` 列；
- **SVG / PNG**：300 DPI 矢量/位图图表。

勾选「框选 ROI」后在图像上拖拽矩形，会按原始像元坐标计算矩形内每个波段的均值与样本标准差（仅统计有限值），绘制半透明 ±1 std 阴影带，并在画布上叠加对应颜色的矩形。加载文件后自动扫描名称含 `wavelength` / `wl` / `bands` / `lambda`、长度与波段数一致的一维变量作为波长轴，多候选时可在窗口下拉切换。

## 5. 支持的 MAT 格式

| 格式 | 读取方式 |
|---|---|
| MATLAB v7.2 及以下 | `scipy.io.loadmat` |
| MATLAB v7.3 (HDF5) | `h5py`（scipy 失败时自动回退） |

MATLAB 元数据（`__header__` / `__version__` / `__globals__`）自动过滤；
v7.3 的 `#refs#` 引用组自动跳过。

## 6. 常见问题

**Q: 图像显示全黑或全白？**
确认 Normalization 已勾选；数据若含有极端异常值，切换到 `PERCENTILE` 模式。

**Q: 波段数不对 / 图像像是旋转错位？**
数据可能是 `CHW`（波段在第一个维度），在 Dimension Order 中手动选择 `CHW`。

**Q: 提示“不支持 N 维数组”？**
当前版本仅支持二维和三维数值数组的可视化，更高维度变量会在变量树中置灰。
