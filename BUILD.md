# MAT Image Viewer 打包编译说明

使用 PyInstaller 将应用打包为 Windows 11 可执行程序 `MATImageViewer.exe`，
目标机器无需安装 Python 环境即可运行。

## 1. 环境准备

```bash
# Python 3.12.14，推荐使用 conda 环境
conda activate mosai312

# 安装运行依赖 + 打包工具
pip install -r requirements.txt
```

确认 PyInstaller 可用：

```bash
pyinstaller --version
```

## 2. 一键打包

在项目根目录（`main.py` 所在目录）执行：

```bash
pyinstaller --noconfirm --clean MATImageViewer.spec
```

也可以直接运行打包脚本：

```bash
build_exe.bat
```

> 必须使用 `MATImageViewer.spec` 打包（而不是直接 `pyinstaller main.py`），
> spec 中会剔除构建机 PATH 里来自 Anaconda 的错误 DLL，详见下方常见问题。

参数说明：

| 参数 | 作用 |
|---|---|
| `--noconfirm` | 覆盖旧的构建产物，不再询问 |
| `--clean` | 构建前清理 PyInstaller 缓存 |
| `--windowed` | 窗口程序，启动时不弹出黑色控制台 |
| `--name MATImageViewer` | 生成的 exe 名称 |

## 3. 打包结果

```text
dist/
└── MATImageViewer/
    ├── MATImageViewer.exe   ← 双击即可运行
    └── _internal/           ← 依赖的运行时文件（必须与 exe 一起分发）
```

分发时将整个 `dist/MATImageViewer/` 文件夹拷贝给用户即可。

### 单文件模式（可选）

如果只需要一个 exe 文件（启动稍慢，体积更大），在 `MATImageViewer.spec`
中将 `EXE(...)` 改为不带 `exclude_binaries=True`、并移除 `COLLECT` 步骤，
同样保留 `a.binaries` 的 DLL 过滤逻辑后重新打包。

产物为 `dist/MATImageViewer.exe`，可直接单独分发。

## 4. 常见问题

**Q: 双击 exe 报错 `ImportError: DLL load failed while importing QtWidgets: 找不到指定的程序`？**

真实根因（已在本项目修复）：构建机的系统 PATH 中包含
`D:\software_env\anaconda3\Library\bin`，PyInstaller 做依赖分析时把
**conda 版 `icuuc.dll`（ICU 73，导出符号带 `_73` 后缀重命名）** 打进了包内。
而 `Qt6Core.dll` 导入的是**无后缀**符号（如 `ucnv_open`，由 Windows 11
`System32\icuuc.dll` 提供），包内的错误 ICU 优先命中后找不到对应函数，
于是报 127「找不到指定的程序」。

修复方式（已固化在 `MATImageViewer.spec` 中）：打包时从 `a.binaries`
剔除 `icu*` / `api-ms-win-*` / `ucrtbase*` 等来自 Anaconda 的 DLL，
让 Windows 从 System32 解析。**请务必使用 spec 文件打包**：

```bash
pyinstaller --noconfirm --clean MATImageViewer.spec
```

（直接使用 `pyinstaller ... main.py` 会绕过该过滤，重新引入此问题。
`build_exe.bat` 已改为调用 spec 文件。）

**Q: 打包后启动报错缺少 scipy / h5py 模块？**

PyInstaller 偶尔漏掉隐式依赖，在 `MATImageViewer.spec` 的
`hiddenimports=[...]` 中加入 `'scipy.io'`、`'h5py'` 后重新打包。

**Q: 杀毒软件误报？**

PyInstaller 打包的 exe 偶尔会被误报，可将输出目录加入杀软白名单，
或改用 `--onefile` 之外的目录模式分发。

**Q: 想修改 exe 图标？**

准备 `icon.ico` 后，在 `MATImageViewer.spec` 的 `EXE(...)` 中加入
`icon='icon.ico'` 再重新打包。

**Q: 构建体积太大？**

确保在专用 conda 环境中打包（只装 requirements.txt 中的依赖），
PyInstaller 会把环境中的所有包都分析进去，环境越干净体积越小。

## 5. 验证打包结果

```bash
# 打包完成后运行一次，确认窗口正常打开
dist\MATImageViewer\MATImageViewer.exe
```

打开一个 `.mat` 文件，确认：变量树正常显示、波段滑块可用、
RGB 合成正常、右键光谱曲线正常弹出，即打包成功。
