# MAT Image Viewer --- Win11 桌面应用开发 Plan

## 1. 项目目标

开发一个基于 **Python 3.12.14** 的 Windows 11 桌面应用，用于读取 `.mat`
文件并根据数据维度、波段、RGB
通道、归一化、尺寸等参数生成对应图片，方便快速判断 `.mat`
文件中存储的图像内容。

核心工作流：

``` text
选择 .mat 文件 / 文件夹
        ↓
读取 .mat
        ↓
解析内部变量
        ↓
识别数组 Shape / dtype / 数值范围
        ↓
选择需要查看的变量
        ↓
设置显示参数
        ↓
二维 / 单波段 / RGB / HSI / MSI 可视化
        ↓
动态修改参数
        ↓
实时重新生成图片
```

主要解决科研过程中拿到一个 `.mat`
文件后，无法直观判断其中存储内容的问题。

------------------------------------------------------------------------

## 2. 技术栈

``` text
Python              3.12.14

GUI
└── PySide6

MAT读取
├── scipy.io.loadmat
└── h5py                 # MATLAB v7.3

数据处理
└── numpy

图像显示
└── matplotlib

图像处理
├── numpy
└── opencv-python

打包
└── PyInstaller

目标系统
└── Windows 11
```

GUI 推荐使用 **PySide6**，方便后续扩展变量树、波段滑块、RGB
合成、光谱曲线、多图对比以及 Mosaic/PAN/GT 查看等科研功能。

------------------------------------------------------------------------

## 3. 动态参数统一抽取

建立：

``` text
config.py
```

统一管理应用默认参数。

``` python
# ============================================================
# 文件参数
# ============================================================

DEFAULT_PATH = r"D:\Dataset"
MAT_EXTENSION = ".mat"
RECURSIVE_SEARCH = False


# ============================================================
# MAT 数据参数
# ============================================================

IGNORE_MAT_METADATA = True
AUTO_SQUEEZE = True


# ============================================================
# 数据维度
# ============================================================

DIMENSION_MODE = "AUTO"

# 可选：
# AUTO
# HWC
# CHW


# ============================================================
# 波段显示
# ============================================================

BAND_INDEX = 15
AUTO_BAND = True


# ============================================================
# RGB 合成
# ============================================================

RGB_MODE = False

RED_BAND = 20
GREEN_BAND = 10
BLUE_BAND = 5


# ============================================================
# 图像归一化
# ============================================================

NORMALIZE = True

NORMALIZE_MIN = 0.0
NORMALIZE_MAX = 1.0


# ============================================================
# 灰度图
# ============================================================

COLORMAP = "gray"


# ============================================================
# 图像尺寸
# ============================================================

AUTO_RESIZE = False

OUTPUT_WIDTH = 512
OUTPUT_HEIGHT = 512

INTERPOLATION = "bilinear"


# ============================================================
# 显示参数
# ============================================================

SHOW_AXIS = False
SHOW_TITLE = True
SHOW_COLORBAR = False


# ============================================================
# 窗口参数
# ============================================================

WINDOW_WIDTH = 1400
WINDOW_HEIGHT = 900


# ============================================================
# 图像缩放
# ============================================================

DEFAULT_ZOOM = 1.0
MIN_ZOOM = 0.1
MAX_ZOOM = 10.0


# ============================================================
# 数值显示
# ============================================================

SHOW_MIN = True
SHOW_MAX = True
SHOW_MEAN = True
SHOW_STD = True
```

`config.py` 只负责提供默认值。

应用运行之后，动态参数应通过 GUI 修改，并统一保存到 `ViewerSettings`
中，而不是散落在各个函数内部。

------------------------------------------------------------------------

## 4. UI 总体布局

推荐采用科研软件常见的三栏布局：

``` text
┌───────────────────────────────────────────────────────────────┐
│ MAT Image Viewer                         打开文件  打开文件夹 │
├───────────────┬───────────────────────────────┬───────────────┤
│               │                               │               │
│ 文件列表      │                               │ 参数          │
│               │                               │               │
│ balloons.mat  │                               │ Variable      │
│ beads.mat     │          图像显示区           │ image         │
│ chart.mat     │                               │               │
│ cloth.mat     │                               │ Shape         │
│               │                               │ 512×512×31    │
│               │                               │               │
│               │                               │ Band          │
│               │                               │ [====15====]  │
│               │                               │               │
│               │                               │ RGB ☑         │
│               │                               │ R 20          │
│               │                               │ G 10          │
│               │                               │ B 5           │
│               │                               │               │
├───────────────┴───────────────────────────────┴───────────────┤
│ Shape: 512×512×31 | float32 | Min 0 | Max 1 | Band 15        │
└───────────────────────────────────────────────────────────────┘
```

主要区域：

-   左侧：MAT 文件浏览器
-   中间：图像显示区域
-   右侧：动态参数控制区域
-   底部：当前数据状态和统计信息

------------------------------------------------------------------------

## 5. 文件浏览功能

### 5.1 打开单个 MAT 文件

提供：

``` text
打开 MAT
```

例如：

``` text
D:\Dataset\ICVL\BGU_0522-1113.mat
```

选择之后立即读取和解析。

### 5.2 打开 MAT 文件夹

例如：

``` text
D:\Dataset\ICVL\
```

自动搜索当前目录中的 `.mat` 文件：

``` text
ICVL
│
├── BGU_0522-1113.mat
├── BGU_0522-1127.mat
├── BGU_0522-1136.mat
├── BGU_0522-1202.mat
└── ...
```

左侧显示：

``` text
MAT Files (100)

BGU_0522-1113.mat
BGU_0522-1127.mat
BGU_0522-1136.mat
BGU_0522-1202.mat
...
```

点击文件后立即读取。

支持参数：

``` python
RECURSIVE_SEARCH = False
```

后续可以支持递归搜索子目录。

------------------------------------------------------------------------

## 6. MAT 文件解析

读取 `.mat` 后获取其中的变量。

例如：

``` text
Variables

GT
HSI
PAN
Mosaic
```

GUI 中显示：

``` text
变量

▼ GT
  Shape: (512, 512, 31)

▼ PAN
  Shape: (512, 512)

▼ Mosaic
  Shape: (512, 512, 8)
```

点击不同变量，中间图像显示区域立即切换。

需要过滤 MATLAB 自动生成的元数据：

``` text
__header__
__version__
__globals__
```

MATLAB v7.3 文件使用 `h5py` 读取。

------------------------------------------------------------------------

## 7. Shape 与维度处理

科研数据不一定全部采用：

``` text
H × W × C
```

可能出现：

``` text
512 × 512 × 31
```

也可能：

``` text
31 × 512 × 512
```

GUI 提供：

``` text
Dimension Order

○ AUTO
○ HWC
○ CHW
```

默认：

``` text
AUTO
```

### AUTO 判断示例

``` text
(512, 512, 31)
           ↑
        较小维度

推测：
H = 512
W = 512
C = 31
```

对于：

``` text
(31, 512, 512)
 ↑
较小维度

推测：
C = 31
H = 512
W = 512
```

自动判断必须允许用户手动覆盖，因为维度推测不能保证所有数据集都正确。

------------------------------------------------------------------------

## 8. Band 动态选择

假设：

``` text
Shape = 512 × 512 × 31
```

GUI 自动生成：

``` text
Band

0 ────────●──────────── 30
           15

当前：Band 15
```

支持：

-   Slider
-   SpinBox
-   两者同步

拖动：

``` text
Band 15
   ↓
Band 16
   ↓
Band 17
```

中间图像实时重新生成。

核心数据选择：

``` python
band_image = data[:, :, band_index]
```

如果开启：

``` python
AUTO_BAND = True
```

默认选择：

``` python
band_index = channels // 2
```

------------------------------------------------------------------------

## 9. RGB Composite 模式

提供两种显示模式：

``` text
Display Mode

○ Single Band
○ RGB Composite
```

### Single Band

``` python
image = data[:, :, BAND_INDEX]
```

### RGB Composite

``` python
r = data[:, :, RED_BAND]
g = data[:, :, GREEN_BAND]
b = data[:, :, BLUE_BAND]

rgb = np.stack(
    [r, g, b],
    axis=-1
)
```

GUI 参数：

``` text
RGB Composite

R Band   [20]
G Band   [10]
B Band   [5]
```

修改 R/G/B Band 后实时重新生成 RGB 图像。

------------------------------------------------------------------------

## 10. Normalization

提供：

``` text
Normalization

☑ Enable

Mode:
○ Min-Max
○ Percentile
○ None
```

第一版必须实现：

``` text
Min-Max
```

计算：

``` text
       X - min(X)
X' = ─────────────
     max(X)-min(X)
```

输出范围：

``` text
0 ~ 1
```

第二阶段增加：

``` text
Percentile
2% ~ 98%
```

降低异常极值对可视化效果的影响。

------------------------------------------------------------------------

## 11. Colormap

对于二维图像和单波段图像支持：

``` text
gray
viridis
plasma
inferno
magma
jet
```

默认：

``` python
COLORMAP = "gray"
```

PAN 图像默认使用 `gray`。

------------------------------------------------------------------------

## 12. Resize

Resize 与数组 Shape 必须在概念和代码上区分。

GUI：

``` text
Resize

☐ Enable

Width:   512
Height:  512

Interpolation:
Nearest
Bilinear
Bicubic
```

例如：

``` text
1024 × 1024
     ↓
512 × 512
```

需要通过真正的 Resize 操作完成，禁止使用 `reshape()` 替代图像缩放。

------------------------------------------------------------------------

## 13. 图像信息面板

实时显示：

``` text
File
BGU_0522-1113.mat

Variable
HSI

Shape
(512, 512, 31)

Dimension
HWC

dtype
float32

Band
15 / 30

Min
0.00123

Max
0.98231

Mean
0.31283

Std
0.18273
```

信息包括：

-   文件名
-   当前变量
-   原始 Shape
-   Dimension Mode
-   dtype
-   当前 Band
-   Min
-   Max
-   Mean
-   Std

------------------------------------------------------------------------

## 14. 图像交互

第一版支持：

### Zoom

鼠标滚轮：

``` text
Zoom In / Zoom Out
```

范围：

``` python
MIN_ZOOM = 0.1
MAX_ZOOM = 10.0
```

### Pan

鼠标拖动图片进行平移。

### Fit Image

双击或者点击按钮：

``` text
Fit
```

自动恢复适应窗口大小。

### Pixel Inspector

鼠标移动到图像像素：

``` text
X = 218
Y = 376
Value = 0.7281
```

HSI 模式增加：

``` text
X = 218
Y = 376
Band = 15
Value = 0.7281
```

------------------------------------------------------------------------

## 15. 第二阶段：光谱曲线

对于：

``` text
HSI
512 × 512 × 31
```

点击某个像素：

``` text
(x=210, y=315)
```

读取：

``` python
spectrum = data[315, 210, :]
```

生成该像素的光谱曲线：

``` text
Intensity
   │
1.0│                 ╭─╮
   │             ╭───╯ ╰╮
0.8│       ╭─────╯       ╰╮
   │   ╭───╯               ╰─
0.6│───╯
   │
   └──────────────────────────── Band
     0  5  10  15  20  25  30
```

后续如果数据集提供真实波长信息，可以将横轴从 Band Index 升级为
Wavelength。

------------------------------------------------------------------------

## 16. 项目目录结构

``` text
mat-image-viewer/
│
├── main.py
├── config.py
├── requirements.txt
├── README.md
│
├── app/
│   │
│   ├── __init__.py
│   ├── main_window.py
│   │
│   ├── controllers/
│   │   ├── file_controller.py
│   │   └── image_controller.py
│   │
│   ├── widgets/
│   │   ├── file_browser.py
│   │   ├── image_viewer.py
│   │   ├── parameter_panel.py
│   │   ├── variable_panel.py
│   │   └── info_panel.py
│   │
│   └── dialogs/
│       └── settings_dialog.py
│
├── core/
│   │
│   ├── mat_reader.py
│   ├── mat_parser.py
│   ├── dimension_detector.py
│   ├── image_processor.py
│   ├── normalizer.py
│   └── rgb_composer.py
│
├── models/
│   ├── mat_file.py
│   ├── mat_variable.py
│   └── viewer_settings.py
│
└── utils/
    ├── file_utils.py
    └── image_utils.py
```

架构原则：

``` text
GUI
 ↓
Controller
 ↓
Core
 ↓
NumPy / SciPy / h5py
```

禁止在 `main_window.py` 中直接堆积大量数据处理逻辑。

------------------------------------------------------------------------

## 17. ViewerSettings

动态参数统一使用数据模型管理：

``` python
from dataclasses import dataclass


@dataclass
class ViewerSettings:

    dimension_mode: str = "AUTO"

    band_index: int = 15

    display_mode: str = "SINGLE_BAND"

    red_band: int = 20
    green_band: int = 10
    blue_band: int = 5

    normalize: bool = True
    normalize_mode: str = "MIN_MAX"

    colormap: str = "gray"

    auto_resize: bool = False
    output_width: int = 512
    output_height: int = 512

    interpolation: str = "bilinear"

    show_axis: bool = False
    show_title: bool = True
    show_colorbar: bool = False

    zoom: float = 1.0
```

GUI 修改：

``` text
Band 15 → Band 20
```

对应：

``` python
settings.band_index = 20
```

然后统一调用：

``` python
image = image_processor.render(
    data,
    settings
)
```

------------------------------------------------------------------------

## 18. 核心渲染流程

统一设计：

``` python
image = render_image(
    mat_data,
    settings
)
```

内部流程：

``` text
MAT Variable
     ↓
Squeeze
     ↓
Dimension Detector
     ↓
转换为统一 HWC
     ↓
┌──────────────┐
│ Display Mode │
└──────┬───────┘
       │
 ┌─────┴─────────┐
 ↓               ↓
Single Band      RGB
 ↓               ↓
Band选择         R/G/B Band选择
 └──────┬────────┘
        ↓
Normalization
        ↓
Resize（可选）
        ↓
Render
        ↓
GUI
```

GUI 只负责修改参数和展示结果，图像处理逻辑全部放在 Core 层。

------------------------------------------------------------------------

## 19. MVP 开发阶段

### Phase 1 --- 项目框架

目标：

-   创建项目目录
-   创建虚拟环境
-   安装依赖
-   PySide6 主窗口正常启动
-   建立基础三栏布局

验收：

``` text
python main.py
```

能够正常打开窗口。

------------------------------------------------------------------------

### Phase 2 --- 单 MAT 文件

实现：

-   打开 `.mat`
-   scipy.io.loadmat
-   MAT 变量解析
-   元数据过滤
-   异常处理

------------------------------------------------------------------------

### Phase 3 --- 文件夹加载

实现：

-   打开文件夹
-   搜索 `.mat`
-   左侧文件列表
-   点击文件加载

------------------------------------------------------------------------

### Phase 4 --- 二维图像

实现：

-   `(H, W)` 数据识别
-   PAN
-   灰度图
-   单波段图像
-   Matplotlib / Qt 图像显示

------------------------------------------------------------------------

### Phase 5 --- HSI / MSI

实现：

-   `(H, W, C)`
-   Band Slider
-   Band SpinBox
-   实时切换波段

------------------------------------------------------------------------

### Phase 6 --- Dimension Detector

实现：

``` text
AUTO
HWC
CHW
```

并允许手动覆盖自动判断结果。

------------------------------------------------------------------------

### Phase 7 --- RGB Composite

实现：

``` text
R Band
G Band
B Band
```

动态组合 RGB。

------------------------------------------------------------------------

### Phase 8 --- Normalization

实现：

``` text
Min-Max
None
```

后续增加 Percentile。

------------------------------------------------------------------------

### Phase 9 --- 图像交互

实现：

-   Zoom
-   Pan
-   Fit
-   Pixel Inspector

------------------------------------------------------------------------

### Phase 10 --- 数据统计

实现：

-   Shape
-   dtype
-   Min
-   Max
-   Mean
-   Std
-   当前 Band

------------------------------------------------------------------------

### Phase 11 --- MATLAB v7.3

实现：

``` text
h5py
```

如果 `scipy.io.loadmat()` 无法读取，自动尝试 h5py。

------------------------------------------------------------------------

### Phase 12 --- Windows EXE

使用：

``` text
PyInstaller
```

生成 Windows 11 可执行程序。

目标：

``` text
MATImageViewer.exe
```

用户无需进入 Python 环境即可启动。

------------------------------------------------------------------------

## 20. 第二阶段科研功能

第一版稳定后扩展：

``` text
MAT Image Viewer
        │
        ├── HSI Viewer
        │      ├── Band
        │      ├── RGB Composite
        │      └── Spectrum Curve
        │
        ├── PAN Viewer
        │
        ├── Mosaic Viewer
        │
        ├── GT Viewer
        │
        └── Comparison
               │
               ├── HSI
               ├── Mosaic
               ├── PAN
               └── GT
```

多图对比：

``` text
┌──────────────────┬──────────────────┐
│                  │                  │
│      Mosaic      │       PAN        │
│                  │                  │
├──────────────────┼──────────────────┤
│                  │                  │
│       GT         │      Result      │
│                  │                  │
└──────────────────┴──────────────────┘
```

后续可进一步用于 Mosaic + PAN Fusion 实验结果查看。

------------------------------------------------------------------------

## 21. Vibe Coding Agent 项目 Prompt

下面内容可以直接交给 Codex、Claude Code 或其他 Coding Agent。

``` text
项目名称：MAT Image Viewer

开发一个运行在 Windows 11 上的科研 MAT 图像查看桌面应用。

技术栈：
- Python 3.12.14
- PySide6
- NumPy
- SciPy
- h5py
- Matplotlib
- OpenCV
- PyInstaller

核心目标：
用户可以打开单个 .mat 文件或者一个包含多个 .mat 文件的文件夹，
程序解析 MAT 文件内部变量，并将其中二维、RGB、多光谱和高光谱数组
转换为可视化图像。

架构要求：
1. main.py 只负责程序入口。
2. GUI、数据读取、数据处理、配置、模型必须分层。
3. 每个方法只负责一个明确功能。
4. 所有动态参数必须抽取到 ViewerSettings。
5. 所有默认参数必须集中在 config.py。
6. 禁止在 GUI 代码中直接实现 MAT 数据处理逻辑。
7. 图像处理统一通过 ImageProcessor。
8. MAT 文件读取统一通过 MatReader。
9. Shape / HWC / CHW 判断统一通过 DimensionDetector。
10. 保持模块低耦合，方便后续加入 HSI、Mosaic、PAN Fusion 功能。

第一阶段实现：

- 打开单个 .mat
- 打开 MAT 文件夹
- MAT 文件列表
- MAT 内部变量列表
- Shape 显示
- dtype 显示
- min/max/mean/std
- 2D 图像显示
- HSI/MSI 图像显示
- Band Slider
- Band SpinBox
- Single Band 模式
- RGB Composite 模式
- R/G/B Band 参数
- AUTO/HWC/CHW
- Min-Max Normalization
- Colormap
- Resize
- Zoom
- Pan
- Fit Image
- MATLAB v7.3 h5py 支持

默认参数：

dimension_mode = AUTO
band_index = 15

display_mode = SINGLE_BAND

red_band = 20
green_band = 10
blue_band = 5

normalize = True
normalize_mode = MIN_MAX

colormap = gray

auto_resize = False
output_width = 512
output_height = 512
interpolation = bilinear

show_axis = False
show_title = True
show_colorbar = False

zoom = 1.0

程序入口必须：

if __name__ == "__main__":
    main()

开发过程中按照：
Phase 1 → Phase 12
逐阶段开发。

每完成一个 Phase：
1. 检查代码是否可以运行。
2. 检查是否存在异常。
3. 检查模块职责是否清晰。
4. 不要破坏之前已经实现的功能。
5. 再进入下一阶段。

不要一次性生成整个项目后再进行调试。
```

------------------------------------------------------------------------

## 22. 第一版完成标准

v1.0 至少需要满足：

-   Windows 11 正常运行
-   Python 3.12.14 兼容
-   支持单 `.mat` 文件
-   支持 MAT 文件夹
-   支持普通二维数据
-   支持 HSI / MSI 三维数据
-   支持 Band 动态切换
-   支持 RGB Composite
-   支持 HWC / CHW
-   支持归一化
-   支持图像缩放和平移
-   支持变量和统计信息查看
-   支持 MATLAB v7.3
-   可以打包为 Windows `.exe`
-   数据处理与 GUI 分层
-   动态参数统一由 `ViewerSettings` 管理

第一版优先保证 **文件读取、变量查看、Band Slider、RGB
Composite、HWC/CHW、文件夹浏览和图像显示**
的稳定性，再扩展科研分析功能。
