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
