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
    # 进 _internal（约 4GB），在此排除
    excludes=["torch", "torchvision", "torchaudio"],
    noarchive=False,
    optimize=0,
)

# ---------------------------------------------------------------------------
# 过滤错误的二进制依赖：
# 构建机的 PATH 中包含 Anaconda 的 Library\bin，PyInstaller 的依赖分析会
# 把 conda 版 icuuc.dll / icudt73.dll（符号带 _73 后缀重命名）打进包中，
# 而 Qt6Core.dll 需要无后缀符号（由 Windows System32 自带的 icuuc.dll 提供），
# 否则启动时报 "DLL load failed while importing QtWidgets: 找不到指定的程序"。
# 同时剔除 conda 版 api-ms-win-* / ucrtbase.dll（旧版 UCRT 会遮蔽系统 API 集）。
# ---------------------------------------------------------------------------
_BAD_DLL_PREFIXES = ("icu", "api-ms-win-", "ucrtbase")

a.binaries = [
    b for b in a.binaries
    if not b[0].lower().startswith(_BAD_DLL_PREFIXES)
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
