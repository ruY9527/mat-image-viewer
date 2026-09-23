@echo off
REM MAT Image Viewer 一键打包脚本
REM 需要先安装依赖: pip install -r requirements.txt
REM 注意: 必须使用 MATImageViewer.spec 打包，
REM       其中会剔除构建机 PATH 中 Anaconda 的错误 icu/api-ms-win DLL，
REM       否则 exe 启动报 "DLL load failed while importing QtWidgets"。

cd /d %~dp0
pyinstaller --noconfirm --clean MATImageViewer.spec

if %errorlevel% == 0 (
    echo.
    echo ============================================
    echo 打包成功: dist\MATImageViewer\MATImageViewer.exe
    echo ============================================
) else (
    echo.
    echo 打包失败，请检查上方错误信息
)
pause
