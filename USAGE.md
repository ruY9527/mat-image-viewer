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
│ 工具栏: 打开文件  打开文件夹  保存图片  Fit  设置               │
├───────────────┬───────────────────────────────┬───────────────┤
│ MAT 文件列表   │                               │ 参数面板       │
│               │                               │  Dimension    │
│               │                               │  Display Mode │
│───────────────│         图像显示区             │  Band         │
│ MAT 变量树     │                               │  RGB Composite│
│               │                               │  Normalization│
│               │                               │  Colormap     │
│               │                               │  Resize       │
│               │                               │───────────────│
│               │                               │ 信息面板       │
├───────────────┴───────────────────────────────┴───────────────┤
│ 状态栏: Shape | dtype | Min | Max | Band / 像素值              │
└───────────────────────────────────────────────────────────────┘
```

## 4. 基本操作

### 4.1 打开数据

- **打开文件**（Ctrl+O）：选择单个 `.mat` 文件，立即读取解析。
- **打开文件夹**（Ctrl+Shift+O）：选择文件夹，自动搜索其中的 `.mat`
  文件并填入左侧列表，点击列表项即加载。
- 在「设置」对话框中可修改默认路径、开启**递归搜索子目录**。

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
| Normalization | `MIN_MAX` 归一化到 0~1；`PERCENTILE` 按 2%~98% 截断归一化；取消勾选则不归一化 |
| Colormap | 单波段伪彩色：gray / viridis / plasma / inferno / magma / jet |
| Resize | 勾选后将图像缩放到指定 Width × Height，插值方式可选 nearest / bilinear / bicubic |

所有参数修改后图像**实时重新渲染**。

### 4.4 图像交互

| 操作 | 效果 |
|---|---|
| 鼠标滚轮 | 缩放图像（0.1x ~ 10x） |
| 左键拖动 | 平移图像 |
| 双击 / 工具栏 Fit（Ctrl+0） | 适应窗口大小 |
| 鼠标移动 | 状态栏显示像素坐标与数值（HSI 含 Band 信息） |
| 右键点击 | 弹出该像素的光谱曲线（多波段数据） |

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
