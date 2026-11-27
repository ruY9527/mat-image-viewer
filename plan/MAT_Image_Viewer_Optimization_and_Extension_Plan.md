# MAT Image Viewer — 深度优化与功能扩展方案

> 本文档基于对 `mat-image-viewer` 全量源码（`core/`、`models/`、`utils/`、`app/` 及打包配置）的逐行审计编写，旨在为后续迭代提供**可直接落地、分阶段验收**的工程化路线图。

---

## 0. 架构现状与开发约束（执行前必读）

### 0.1 现有优势（必须保留）
- **清晰的分层架构**：`GUI (app/) → Controller (app/controllers/) → Core (core/) → NumPy/SciPy/h5py`。
- **`core/` 层纯净无 GUI 依赖**：所有数据处理模块均可在无桌面环境下独立测试。
- **状态集中管理**：运行时动态显示参数统一收口在 `models/viewer_settings.py`（`ViewerSettings`）。
- **Windows 打包防护完备**：`main.py` 中的 `_sanitize_dll_path()` 与 `MATImageViewer.spec` 中的 DLL 过滤逻辑解决了 Anaconda/System32 ICU 冲突问题。

### 0.2 改造硬性约束
1. **严禁破坏分层**：`core/` 和 `models/` 不得导入 `PySide6`；复杂业务逻辑不得堆砌到 `MainWindow`。
2. **向后兼容**：保留现有 `testdata/`（`demo_chw.mat`、`demo_hwc.mat`、`demo_v73.mat`）与常规 v5/v7.2/v7.3 `.mat` 的无缝打开体验。
3. **打包兼容**：新增依赖前必须评估对 `MATImageViewer.spec` 及最终 `dist/MATImageViewer` 体积的影响，不得破坏 `_sanitize_dll_path()` 和 spec 过滤规则。
4. **每阶段必须可独立验收**：优先修 Bug 与性能瓶颈，再做工程化与新功能扩展，每完成一个阶段运行单元测试与基础 GUI 烟雾测试。

---

## 1. Phase 1：关键缺陷修复与边界加固（P0，最高优先级）

### P0-1. 切换 Dimension Order 后波段控件范围未同步
- **问题定位**：
  - `app/main_window.py` (`select_variable`, L166-L178; `refresh_render`, L180-L216)
  - `app/widgets/parameter_panel.py` (`_build_dimension_group`, L58-L69; `set_channel_count`, L211-L238)
- **根因分析**：
  - 只有在 `select_variable()` 时调用了 `parameter_panel.set_channel_count(channels)`。
  - 当用户在右侧面板手动切换 `AUTO / HWC / CHW` 时，仅触发 `settings_changed → refresh_render()`，并未重新计算通道数并更新 `band_slider`、`band_spin`、`spin_r/g/b` 的范围与 `band_label`。
- **复现路径**：加载 `(31, 512, 512)` 数据（AUTO 识别为 CHW，共 31 通道），手动切换为 `HWC`（应为 512 通道），波段滑块上限仍锁在 `30`；反向切换时滑块值越界并被 `np.clip` 静默截断，UI 显示与实际渲染不一致。
- **修复方案**：
  - 在 `ParameterPanel` 中区分维度变化信号（或在 `refresh_render()` 前/维度切换回调中），重新调用 `self.image_controller.channel_count()`；若通道数发生变化，调用 `parameter_panel.update_channel_count(channels, reset_band=False)` 更新控件范围并将当前波段安全 clamp 到 `[0, channels - 1]`，同时更新 `rb_rgb` 可用状态与 `band_label`（注意用 `_updating` 避免循环触发）。
- **验收标准**：任意 3D 变量在 `AUTO / HWC / CHW` 间来回切换时，波段滑块上限、RGB SpinBox 上限、状态栏 `Band x / max` 与实际渲染完全一致，不出现越界或重复渲染死循环。

---

### P0-2. RGB 模式下重复归一化且忽略关闭开关
- **问题定位**：
  - `core/image_processor.py` (`render`, L50-L56; `_render_rgb`, L79-L93)
- **根因分析**：
  - `_render_rgb()` 内部硬编码了逐通道 Min-Max 归一化，完全忽略 `settings.normalize` 和 `settings.normalize_mode`。
  - 返回 `render()` 后，若 `settings.normalize` 为 True，第 55-56 行又对已归一化的 `(H, W, 3)` 图像执行一次**全局** `self._normalizer.normalize(image, settings.normalize_mode)`。在 `PERCENTILE` 模式下会跨三个通道联合求 2%~98% 分位数，导致严重偏色；在关闭归一化时依然被强制 Min-Max。
- **修复方案**：
  - 移除 `_render_rgb()` 内部的硬编码归一化，仅负责按 `(r, g, b)` 组装原始浮点 `(H, W, 3)` 数组。
  - 在 `Normalizer.normalize()` 中支持 `per_channel: bool = True`（当输入为 3 通道图像且 `per_channel=True` 时，逐通道独立应用 `MIN_MAX` 或 `PERCENTILE`；`MODE_NONE` 或 `settings.normalize=False` 时直接返回原值）。
- **验收标准**：
  - 关闭归一化（或选 `NONE`）时，RGB 合成直接使用原始像素值；
  - 开启 `MIN_MAX` / `PERCENTILE` 时，R/G/B 三通道各自独立按对应算法拉伸，仅执行一次归一化。

---

### P0-3. `NaN` / `Inf` 无效像元导致全图变黑与统计失效
- **问题定位**：
  - `core/normalizer.py` (`min_max_normalize`, L33-L43; `percentile_normalize`, L46-L59)
  - `core/image_processor.py` (`_statistics`, L110-L117)
  - `core/mat_parser.py` (`statistics`, L29-L39)
  - `utils/image_utils.py` (`to_uint8`, L12-L23)
- **根因分析**：
  - 科研/遥感数据常包含 `NaN`（云掩膜、边界填充）或 `±Inf`。现有实现使用 `np.min/max/percentile/mean/std`，只要数组包含一个 `NaN`，`lo/hi` 全部变为 `NaN`，经 `np.clip` 转 `uint8` 后整张图像变全黑，信息面板全显示 `nan`。
- **修复方案**：
  - 归一化与统计计算前先构造有限值掩膜 `finite = np.isfinite(img)`（或统一使用 `np.nanmin/nanmax/nanmean/nanstd/nanpercentile` 对有限值子集计算）。
  - 若全图无有限值，安全返回全 0 图像及 `nan` 统计，不抛出异常。
  - 在 `to_uint8()` 中对非有限值执行 `np.nan_to_num(img, nan=0.0, posinf=255.0, neginf=0.0)`。
  - 信息面板可选补充无效像元提示（如存在 NaN/Inf 时在状态栏或 InfoPanel 提示数量/占比）。
- **验收标准**：构造含 `NaN`、`+Inf`、`-Inf` 及全 `NaN` 的测试数组，单波段与 RGB 模式均可正常归一化显示，统计数值反映有限像元的真实统计。

---

### P0-4. 开启 Resize 后 Pixel Inspector 与光谱曲线坐标错位
- **问题定位**：
  - `app/widgets/image_viewer.py` (`set_image`, L48-L53; `_to_pixel`, L114-L123)
  - `app/controllers/image_controller.py` (`pixel_info`, L78-L98; `spectrum_at`, L100-L108)
- **根因分析**：
  - `ImageViewer._to_pixel()` 返回的是当前显示 `pixmap`（即 Resize 后尺寸 `render_w × render_h`）上的像素坐标；而 `ImageController` 直接拿该坐标去索引未缩放的 `self._result.hwc[y, x, ...]`（原始尺寸 `orig_w × orig_h`）。
- **修复方案**：
  - 在 `RenderResult` 或 `ImageController` 中保留渲染后尺寸 `(render_h, render_w)` 与原始尺寸 `(orig_h, orig_w)`。
  - 提供统一的坐标映射方法 `map_display_to_source(x, y) -> tuple[int, int]`：
    ```python
    src_x = int(x * orig_w / render_w)
    src_y = int(y * orig_h / render_h)
    ```
    并 clamp 到 `[0, orig_w - 1]` 与 `[0, orig_h - 1]`。
  - 当处于 Resize 状态时，Pixel Inspector 显示原图坐标（如 `X=16 Y=16 (disp: 64,64)`），右键光谱曲线也精准采样原图对应像素。
- **验收标准**：对 `64×64×31` 图像开启 Resize 为 `512×512`，鼠标悬停四个角与中心点，查询到的像素值与关闭 Resize 时完全一致，且不会越界失灵。

---

### P0-5. 切换文件/变量自动 Fit 与空态/非图像变量处理
- **问题定位**：
  - `app/main_window.py` (`load_mat_file`, L146-L160; `select_variable`, L166-L178; `refresh_render`, L180-L192)
  - `app/widgets/image_viewer.py` (`show_image`, L55-L58)
  - `app/widgets/variable_panel.py` (`set_mat_file`, L25-L45)
- **根因分析**：
  - `ImageViewer.show_image()` 已实现但从未被调用；切换不同分辨率的变量时画布保持旧缩放倍数。
  - `VariablePanel.set_mat_file()` 固定选中第 0 行，如果第 0 行是 1D/标量（被禁用），不会触发 `variable_selected`，画布残留上一文件的图像。
- **修复方案**：
  - `VariablePanel.set_mat_file()` 遍历寻找第一个未禁用（`image_like=True`）的项并选中；若全部不可显示，发出信号或由 `MainWindow` 清空 `ImageViewer` 与 `InfoPanel`。
  - `MainWindow` 增加 `_pending_fit: bool` 标志：在 `select_variable()` 触发的首次渲染调用 `image_viewer.show_image(...)` 自动适应窗口，后续仅调整参数（换波段、改 colormap、调归一化等）调用 `image_viewer.set_image(...)` 保持当前缩放与平移位置。
- **验收标准**：在 `64×64` 与 `2048×2048` 图像间切换自动居中铺满；加载仅含标量/1D 变量或首变量为 1D 的 `.mat` 文件时无残影。

---

### P0-6. 未归一化负值浮点数据 `to_uint8` 显示异常 & 归一化控件语义统一
- **问题定位**：
  - `utils/image_utils.py` (`to_uint8`, L12-L23)
  - `app/widgets/parameter_panel.py` (`_build_normalize_group`, L117-L127; `_write_settings`, L197-L200)
- **根因分析**：
  - `to_uint8()` 要求 `min >= 0` 且 `max <= 1` 才乘 255，导致 `[-1, 1]` 浮点数据在关闭归一化时几乎全黑。
  - `ParameterPanel` 中既有 `chk_normalize` 又有 `combo_norm_mode` 里的 `"NONE"` 选项，取消勾选时代码把 `settings.normalize_mode` 覆写成 `"NONE"`，造成 UI 与模型不同步。
- **修复方案**：
  - `to_uint8()` 明确策略：浮点数据在 `[-1e-9, 1+1e-9]` 时缩放到 `[0, 255]`；在关闭归一化且存在负值或大范围浮点时，在状态栏/Tooltip 给予清晰提示，或统一保留原始截断语义但对 `[-1, 1]` 区间做合理处理（可由 `mode` 区分）。
  - 统一归一化控件：移除 `combo_norm_mode` 中的 `"NONE"`（由 `Enable` 复选框控制开关，禁用时将下拉框 `setEnabled(False)`），或直接移除复选框只保留下拉框 `MIN_MAX / PERCENTILE / NONE`（推荐后者，更简洁无歧义）。

---

## 2. Phase 2：性能、内存与响应速度优化（P1）

### P1-1. 分阶段渲染管线缓存 + 统计信息缓存（核心性能瓶颈）
- **现状瓶颈分析**：
  - `core/image_processor.py` L69 每次 `render()` 都会调用 `self._statistics(hwc)`，执行 `data.astype(np.float64)` 并扫描整个 `(H, W, C)`。
  - 以常见高光谱数据 `512 × 512 × 224` (`float32`, 235 MB) 为例：单次滑块微调就会额外拷贝 **470 MB** 内存并做 4 次全量遍历，导致拖动波段滑块严重掉帧甚至卡顿。
- **优化设计**：
  - 将统计与处理解耦，在 `ImageController` 或 `ImageProcessor` 内建立轻量级分阶段缓存（以 `(id(variable.data), dimension_mode)` 为 key）：
    1. **Stage 1 — 布局缓存**：缓存转换后的 `hwc` 视图（`np.transpose` 返回视图，零拷贝）及**变量整体统计**（仅在切换变量或维度模式时计算一次，支持惰性计算且不强制整块转 `float64`——优先用原 dtype 或分块/采样统计避免双倍内存峰值）。
    2. **Stage 2 — 渲染中间图缓存**：缓存当前波段/RGB 归一化并 Resize 后的结果 `normalized_image`；当用户仅切换 `colormap` 时，直接复用 `normalized_image` 重新着色，跳过前面全部计算。
  - **额外增益**：在 `InfoPanel` 中可同时展示「变量全局统计」与「当前波段统计」（单波段统计仅针对 2D 切片，耗时 <1ms）。
- **验收指标**：对 `512×512×224` `float32` 测试数据，拖动波段滑块单帧渲染耗时 < 30ms，切换 Colormap 耗时 < 15ms，且不产生持续内存尖峰。

---

### P1-2. Colormap 256 级 LUT 查表加速 + 滑块防抖
- **现状瓶颈**：`utils/image_utils.py` L26-L31 每次都将整张 2D 图转 `float64` 送入 matplotlib colormap，生成 `(H, W, 4)` float64 数组再转 `uint8`。
- **优化设计**：
  - 在 `utils/image_utils.py` 中使用 `@functools.lru_cache` 为每个 colormap 预计算 `(256, 3)` 的 `np.uint8` LUT：
    ```python
    @lru_cache(maxsize=32)
    def _get_colormap_lut(name: str) -> np.ndarray:
        cmap = colormaps.get_cmap(name)
        lut = (cmap(np.linspace(0.0, 1.0, 256))[:, :3] * 255.0).round().astype(np.uint8)
        return np.ascontiguousarray(lut)
    ```
  - 映射时直接 `rgb = lut[to_uint8(gray)]`，一步完成。
  - 在 `ParameterPanel` 中为 `band_slider` 拖动增加 16~25ms 的合并防抖定时器（`QTimer.setSingleShot(True)`），避免高频鼠标事件堆积。

---

### P1-3. 文件缓存 LRU 内存上限控制
- **现状瓶颈**：`app/controllers/file_controller.py` L20 `self._cache = {}` 无限增长，浏览大量 `.mat` 文件会直接 OOM。
- **优化设计**：
  - 用 `collections.OrderedDict` 实现带**字节容量上限**（默认如 `1024 MB`，可在 `config.py` 配置）和**最大文件数**（如 `20`）的 LRU 缓存。
  - 每次 `load()` 计算 `MatFile` 占用字节数（`sum(v.data.nbytes for v in variables)`），超限时按 LRU 顺序淘汰旧文件。
  - 在工具栏或菜单提供「释放缓存」动作，并在状态栏/设置中可查看当前缓存占用。

---

### P1-4. 大文件异步加载（防止 UI 假死）
- **现状瓶颈**：`MainWindow.load_mat_file()` 在主线程同步调用 `FileController.load()`，读取百 MB 级 `.mat` 时窗口无响应。
- **优化设计**：
  - 新增 `app/workers/file_loader.py`（基于 `QRunnable` + `QObject` 信号），通过 `QThreadPool.globalInstance()` 在后台线程读取文件。
  - 引入递增 `request_id` 令牌：用户快速连续点击文件列表时，丢弃过期的后台返回结果，避免竞态错乱。
  - 加载期间在状态栏显示 `"正在加载 xxx.mat ..."` 并设置等待光标，加载完成或失败后恢复。

---

### P1-5. MATLAB v7.3 (HDF5) 懒加载（按需读取变量）
- **现状瓶颈**：`core/mat_reader.py` L79 打开 v7.3 文件时立即把所有 Dataset `np.asarray(item)` 全部读入内存。
- **优化设计**：
  - 扩展 `MatVariable` 支持可选的懒加载回调/元数据模式（`shape`、`dtype`、`ndim` 先从 `h5py.Dataset` 元数据读取，不触发磁盘数据读取）。
  - 仅当用户选中该变量（访问 `.data` 或调用 `ensure_loaded()`）时才读取对应 Dataset 并转置，显著缩短含多个大变量的 v7.3 `.mat` 打开时间。

---

## 3. Phase 3：工程化、交互体验与测试补齐（P1/P2）

### P2-1. 用户配置持久化（`QSettings`）
- 改造 `app/dialogs/settings_dialog.py` 与 `app/main_window.py`：
  - 使用 `QSettings("mat-image-viewer", "MATImageViewer")` 持久化：
    - 默认路径（首次启动时若 `DEFAULT_PATH` 不存在，优雅回退到用户主目录 `Path.home()`）
    - 递归搜索开关、缓存上限
    - 窗口尺寸/位置（`saveGeometry` / `restoreGeometry`）与 `QSplitter` 比例（`saveState` / `restoreState`）
    - 上次使用的 Colormap、归一化模式、Resize 参数等偏好

### P2-2. 拖拽打开与命令行启动参数
- **Drag & Drop**：在 `MainWindow` 开启 `setAcceptDrops(True)`，重写 `dragEnterEvent` / `dropEvent`：
  - 拖入单个或多个 `.mat` 文件 → 直接载入文件列表并打开首个；
  - 拖入文件夹 → 按当前递归设置扫描并打开。
- **CLI 参数**：在 `main.py` 解析 `sys.argv[1:]`，支持直接传入文件路径或文件夹路径（便于在 Windows 上设置 `.mat` 文件关联，双击即开）。

### P2-3. 高频浏览快捷键与剪贴板
- `Left / Right`（或 `[ / ]`）：上一波段 / 下一波段
- `PgUp / PgDown`：上一个文件 / 下一个文件
- `1`：原始 1:1 像素缩放；`0` / `Ctrl+0` / 双击：Fit 适应窗口
- `Ctrl+C`：将当前渲染图像（`QImage`）复制到系统剪贴板，方便直接粘贴到 Word / PPT / 微信 / 论文笔记
- `Space`：开始/暂停波段自动播放（配合 Phase 4 Cine Mode）

### P2-4. 自动化测试套件（`pytest`）
- 新建 `tests/` 目录，围绕 `core/` 与 `utils/` 建立完整单元测试：
  - `tests/test_mat_reader.py`：v5/v7.2 读取、v7.3 HDF5 轴反转与嵌套 Group、元数据过滤、空文件/损坏文件异常
  - `tests/test_dimension_detector.py`：2D、HWC、CHW、AUTO 推断、1D/4D 异常
  - `tests/test_normalizer.py`：Min-Max、Percentile、常量图、含 `NaN`/`Inf`、全 `NaN`、RGB 逐通道归一化
  - `tests/test_image_processor.py`：单波段、RGB 合成、Resize、坐标反算、缓存一致性
  - `tests/test_image_utils.py`：LUT Colormap 输出、uint8/float 转换、`save_image` 落盘校验
- 依赖补充 `pytest`（可写入 `requirements-dev.txt`，避免打进 PyInstaller 发行包）。

### P2-5. 清理未接线配置与依赖精简评估
- 盘点 `config.py` 与 `ViewerSettings` 中未使用的配置（`show_axis`、`show_title`、`show_colorbar`、`PERCENTILE_LOW/HIGH`、`NORMALIZE_MIN/MAX`），决定落地到 UI 或移除冗余定义。
- 评估用 `Pillow` 或 `scipy.ndimage` 替代仅用于 `resize` 的 `opencv-python`（可显著缩小 PyInstaller 打包体积约 50~80MB，需对比插值质量与速度后决策）。

---

## 4. Phase 4：面向科研/遥感场景的核心功能扩展（P2/P3）

### P3-1. 更全面的 MAT 数据结构与维度支持
1. **MATLAB `struct` / `cell` 递归展开**：
   - 在 `MatReader` 中支持解析 `scipy.io.loadmat(..., struct_as_record=False, squeeze_me=...)` 产生的 `mat_struct` 与 `object` ndarray（cell 数组），以路径名（如 `scene/hsi`、`data[0]`）记录，并在 `VariablePanel` 中以真实多层树节点展示。
2. **4D 数组支持（Batch / 时序 / 视频）**：
   - 支持 `(N, H, W, C)` 与 `(N, C, H, W)` 等常见深度学习/时序导出格式；
   - 在 `ParameterPanel` 中检测到 4D 数据时动态显示 `Index / Frame` 滑块，复用现有 3D 渲染管线。
3. **复数数据支持（SAR / MRI / 频谱）**：
   - 检测 `np.iscomplexobj(data)` 时，在参数面板提供复数投影模式：`Magnitude`（幅值）、`Log Magnitude`（`log1p(|z|)`）、`Phase`（相位）、`Real`、`Imag`。

### P3-2. 多格式科研数组扩展（插件化 Reader Registry）
- 抽象 `core/readers/` 注册机制（按扩展名路由），除 `.mat` 外逐步支持：
  - `.npy` / `.npz`（NumPy 原生数组）
  - `.h5` / `.hdf5`（通用 HDF5 数据集）
  - `.tif` / `.tiff`（多波段遥感 TIFF，借助 `tifffile`）
  - `.hdr` + `.raw/.img/.dat`（ENVI 标准高光谱立方体）

### P3-3. 图像增强与科研可视化升级
1. **交互式直方图与自定义对比度拉伸**：
   - 在右侧或可折叠面板展示当前波段直方图，支持手动调整 `Min / Max` 或自定义百分位（如 `1%~99%`、`0.5%~99.5%`）以及 `Gamma` 校正（`0.2 ~ 3.0`）。
2. **Colorbar 叠加显示**：
   - 落地 `show_colorbar`，在单波段模式下的画布侧边绘制带真实物理数值刻度的色标条（导出图片时可选是否包含 Colorbar）。
3. **智能 RGB 波段估算与预设**：
   - 替换硬编码的 `RED=20, GREEN=10, BLUE=5`：当切换新变量且通道数 ≥ 3 时，若默认波段明显不合理（如 224 波段），按比例智能估算（例如 `R≈65%, G≈40%, B≈15%`），并提供快捷预设（如 3 波段自然 RGB `0/1/2`、常见 4/8/31/224 波段真彩/假彩预设）。
4. **波段自动播放（Cine / Sweep Mode）**：
   - 在 Band 控件旁增加播放/暂停按钮与帧率选择（如 5/10/20 FPS），自动轮播波段，便于快速巡检高光谱坏波段与噪声。

### P3-4. 增强版光谱分析工作台（升级 `SpectrumDialog`）
- **非模态多点对比**：改为非模态停靠/独立窗口，允许在图像上连续右键/Shift+点击添加多个采样点，同图叠加多条彩色光谱曲线，并在 `ImageViewer` 上叠加对应颜色的十字标记。
- **ROI 区域平均光谱**：支持框选矩形区域，绘制区域平均光谱曲线 + `±1 std` 半透明阴影带。
- **物理波长轴自动识别**：自动检测同 `.mat` 文件中的 1D 波长变量（名称匹配 `wavelength` / `wl` / `bands` 且长度等于通道数），作为 X 轴（单位 nm）。
- **数据与图表导出**：支持一键导出光谱数据为 `.csv` 以及保存高分辨率 `.png` / `.svg` 图表。

### P3-5. 双图联动对比模式（科研核心刚需）
> 面向全色锐化（Pansharpening）、高光谱融合（HSI-MSI Fusion）、超分、去噪等论文实验结果对比。
- 支持加载两个对比目标（不同 `.mat` 文件，或同一 `.mat` 中的两个变量，如 `GT` vs `Pred`）。
- 提供三种对比视图：
  1. **并排联动（Side-by-Side）**：左右双视图同步缩放、同步平移、同步鼠标十字准星与双像素值显示。
  2. **卷帘对比（Swipe / Curtain）**：同一画布上拖动分割线实时对比两图局部细节。
  3. **残差误差图（Diff Heatmap）**：显示 `|A - B|`（支持伪彩色与倍率缩放），并自动计算 **PSNR、SSIM、RMSE、SAM（光谱角）、ERGAS** 等常用科研指标。

### P3-6. 批量导出工具
- 支持将当前文件夹中所有 `.mat` 文件的指定变量/波段按当前显示参数批量导出为 PNG/JPG；
- 支持将当前 3D 高光谱立方体的所有波段导出为 GIF 动画预览。

---

## 5. 推荐执行顺序与里程碑

| 里程碑 | 包含任务 | 核心目标 | 建议验收方式 |
|---|---|---|---|
| **M1 (稳定性与正确性)** | P0-1 ~ P0-7 | 彻底消灭现有渲染、坐标、NaN、状态同步 Bug | 新增 `pytest` 用例全部通过 + 手工验证 3 份 `testdata` |
| **M2 (流畅度与内存安全)** | P1-1 ~ P1-5 | 大高光谱拖动丝滑、多文件浏览不 OOM、大文件不卡 UI | 生成 `512×512×200` 测试集压测帧率与内存峰值 |
| **M3 (日常好用与工程化)** | P2-1 ~ P2-5 | 配置持久化、拖拽/CLI 打开、快捷键、完整单测覆盖 | 重启配置保留 + 拖拽/双击打开 + PyInstaller 打包验证 |
| **M4 (科研能力跃升)** | P3-1 ~ P3-6 | `struct`/4D/复数、直方图与增强、光谱升级、双图对比 | 按子模块逐个 PR/提交独立验收 |
