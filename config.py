# ============================================================
# MAT Image Viewer 全局默认参数
# 仅提供默认值；运行时动态参数统一由 ViewerSettings 管理
# ============================================================

# ============================================================
# 文件参数
# ============================================================

DEFAULT_PATH = r"D:\Dataset"
MAT_EXTENSION = ".mat"
SUPPORTED_EXTENSIONS = (".mat", ".npy", ".npz", ".h5", ".hdf5", ".tif", ".tiff", ".hdr")
RECURSIVE_SEARCH = False

# 文件 LRU：同时限制文件数与实际已加载数据字节数
FILE_CACHE_MAX_ITEMS = 20
FILE_CACHE_MAX_MB = 1024


# ============================================================
# MAT 数据参数
# ============================================================

IGNORE_MAT_METADATA = True
AUTO_SQUEEZE = True
# 统计分块大小（元素数），临时掩码与有限值副本只保留单块
STATS_CHUNK_SIZE = 1024 * 1024

# MATLAB 自动生成的元数据键
MAT_METADATA_KEYS = ("__header__", "__version__", "__globals__")
# h5py 读取 v7.3 时需要跳过的引用/子系统组（与网页版保持一致）
HDF5_REFS_GROUP = "#refs#"
HDF5_SUBSYSTEM_GROUP = "#subsystem#"

# scipy struct/cell 递归展开的最大深度，防止循环引用导致无限递归
MAX_STRUCT_DEPTH = 16


# ============================================================
# 数据维度
# ============================================================

# 可选: AUTO / HWC / CHW
DIMENSION_MODE = "AUTO"

DIMENSION_MODES = ("AUTO", "HWC", "CHW")


# ============================================================
# 波段显示
# ============================================================

BAND_INDEX = 15
FRAME_INDEX = 0

# 论文局部放大框与 GIF 导出
INSET_ENABLED = False
INSET_SCALE_RATIO = 0.32
INSET_MAX_COUNT = 2
GIF_DEFAULT_FPS = 8
GIF_MIN_FPS = 2
GIF_MAX_FPS = 20
GIF_MAX_SIDE = 512
GIF_MAX_FRAMES = 100
BATCH_NAME_TEMPLATE = "{file}_{var}_b{band}_f{frame}"
AUTO_BAND = True
BAND_RENDER_DEBOUNCE_MS = 20


# ============================================================
# RGB 合成
# ============================================================

RGB_MODE = False

RED_BAND = 20
GREEN_BAND = 10
BLUE_BAND = 5

# RGB 波段预设（按通道数动态过滤）
RGB_PRESETS = {
    "AUTO": "auto",
    "NATURAL_012": (0, 1, 2),
    "BGR_210": (2, 1, 0),
    "NIR_FALSE_COLOR_321": (3, 2, 1),
    "HSI_31_TRUE": (25, 14, 6),
    "AVIRIS_TRUE": (29, 19, 9),
    "AVIRIS_FALSE": (50, 29, 19),
}


# ============================================================
# 显示模式
# ============================================================

# 可选: SINGLE_BAND / RGB
DISPLAY_MODE = "SINGLE_BAND"
DISPLAY_MODES = ("SINGLE_BAND", "RGB")


# ============================================================
# 图像归一化
# ============================================================

NORMALIZE = True

# 可选: MIN_MAX / PERCENTILE / MANUAL / NONE
NORMALIZE_MODE = "MIN_MAX"
NORMALIZE_MODES = ("MIN_MAX", "PERCENTILE", "MANUAL", "NONE")

NORMALIZE_MIN = 0.0
NORMALIZE_MAX = 1.0

PERCENTILE_LOW = 2.0
PERCENTILE_HIGH = 98.0
PERCENTILE_PRESETS = ((1.0, 99.0), (2.0, 98.0), (0.5, 99.5))

MANUAL_MIN: float | None = None
MANUAL_MAX: float | None = None

# Gamma 校正：1.0 表示关闭
GAMMA = 1.0
GAMMA_MIN = 0.2
GAMMA_MAX = 3.0
GAMMA_STEP = 0.05


# ============================================================
# 灰度图
# ============================================================

COLORMAP = "gray"
COLORMAP_INVERT = False

COLORMAPS = (
    "gray",
    "viridis",
    "plasma",
    "inferno",
    "magma",
    "jet",
    "coolwarm",
    "RdBu",
    "seismic",
)


# ============================================================
# 图像尺寸
# ============================================================

AUTO_RESIZE = False

OUTPUT_WIDTH = 512
OUTPUT_HEIGHT = 512

# 可选: nearest / bilinear / bicubic
INTERPOLATION = "bilinear"
INTERPOLATIONS = ("nearest", "bilinear", "bicubic")


# ============================================================
# 复数数据投影模式
# ============================================================

# 可选: MAGNITUDE / LOG_MAGNITUDE / PHASE / REAL / IMAG
COMPLEX_MODE = "MAGNITUDE"
COMPLEX_MODES = ("MAGNITUDE", "LOG_MAGNITUDE", "PHASE", "REAL", "IMAG")


# ============================================================
# Cine 波段轮播
# ============================================================

CINE_DEFAULT_FPS = 10
CINE_FPS_OPTIONS = (5, 10, 15, 20)


# ============================================================
# 双图对比
# ============================================================

COMPARE_MODE = "SIDE_BY_SIDE"
COMPARE_MODES = ("SIDE_BY_SIDE", "SWIPE", "DIFF")
COMPARE_SHARED_SCALE = True
COMPARE_DIFF_GAIN = 1.0
COMPARE_DATA_RANGE: float | None = None
COMPARE_ERGAS_RATIO = 4.0
COMPARE_DIFF_COLORMAP = "inferno"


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

APP_NAME = "MAT Image Viewer"
# 应用版本号：与 web/package.json、git tag、Release 标题保持一致
APP_VERSION = "1.3.0"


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


# ============================================================
# 出厂默认值（用于 QSettings「恢复默认设置」，不随运行时修改）
# ============================================================

FACTORY_DEFAULTS = {
    "DEFAULT_PATH": DEFAULT_PATH,
    "RECURSIVE_SEARCH": RECURSIVE_SEARCH,
    "FILE_CACHE_MAX_ITEMS": FILE_CACHE_MAX_ITEMS,
    "FILE_CACHE_MAX_MB": FILE_CACHE_MAX_MB,
    "DIMENSION_MODE": DIMENSION_MODE,
    "COLORMAP": COLORMAP,
    "NORMALIZE": NORMALIZE,
    "NORMALIZE_MODE": NORMALIZE_MODE,
    "PERCENTILE_LOW": PERCENTILE_LOW,
    "PERCENTILE_HIGH": PERCENTILE_HIGH,
    "INTERPOLATION": INTERPOLATION,
    "SHOW_COLORBAR": SHOW_COLORBAR,
    "COMPLEX_MODE": COMPLEX_MODE,
    "CINE_DEFAULT_FPS": CINE_DEFAULT_FPS,
    "COMPARE_MODE": COMPARE_MODE,
    "COMPARE_SHARED_SCALE": COMPARE_SHARED_SCALE,
    "COMPARE_DIFF_GAIN": COMPARE_DIFF_GAIN,
    "COMPARE_ERGAS_RATIO": COMPARE_ERGAS_RATIO,
    "PERCENTILE_LOW": PERCENTILE_LOW,
    "PERCENTILE_HIGH": PERCENTILE_HIGH,
    "GAMMA": GAMMA,
}
