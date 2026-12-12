# -*- mode: python ; coding: utf-8 -*-


a = Analysis(
    ['main.py'],
    pathex=[],
    binaries=[],
    datas=[],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    # 本应用不使用深度学习框架；环境中安装的 torch 会被依赖分析误打包
    # 进 _internal（约 4GB），在此排除。
    # 同时排除其他 Qt 绑定：构建机可能同时安装 PyQt5/PyQt6，PyInstaller
    # 不允许同一程序收集多套 Qt 绑定，否则打包会中断。
    excludes=[
        "torch", "torchvision", "torchaudio",
        "PyQt5", "PyQt6", "PySide2",
    ],
    noarchive=False,
    optimize=0,
)

# ---------------------------------------------------------------------------
# 过滤错误的二进制依赖：
# 构建机的 PATH 中包含 Anaconda 的 Library\bin，PyInstaller 的依赖分析会
# 把 conda 版无后缀 ICU DLL（符号被重命名）与 api-ms-win-* / ucrtbase.dll
# 打进包中，遮蔽系统 API 集并导致 "DLL load failed while importing QtWidgets"。
# 但 Qt6Core.dll 实际链接的是带版本后缀的 icuuc73.dll / icuin73.dll /
# icudt73.dll，必须保留，否则打包产物同样无法导入 QtWidgets。
# ---------------------------------------------------------------------------
_BAD_DLL_PREFIXES = ("api-ms-win-", "ucrtbase")
_BAD_DLL_NAMES = {"icuuc.dll", "icuin.dll", "icudt.dll", "icuio.dll", "icutu.dll"}

a.binaries = [
    b for b in a.binaries
    if b[0].lower() not in _BAD_DLL_NAMES
    and not b[0].lower().startswith(_BAD_DLL_PREFIXES)
]

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='MATImageViewer',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='MATImageViewer',
)
