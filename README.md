# MAT Image Viewer

运行在 Windows 11 上的科研 `.mat` 图像查看桌面应用。

打开单个 `.mat` 文件或包含多个 `.mat` 文件的文件夹，解析其中的变量，
将二维（PAN / 灰度）、多光谱（MSI）、高光谱（HSI）数组转换为可视化图像，
支持波段切换、RGB 合成、归一化、缩放平移、像素查询与光谱曲线查看。

## 功能特性

- 打开单个 `.mat` 文件 / 打开 `.mat` 文件夹（支持递归搜索）
- MAT 变量列表（自动过滤 `__header__` 等元数据）
- 支持 MATLAB v7.3（h5py，scipy 读取失败时自动回退）
- Shape / dtype / Min / Max / Mean / Std 实时显示
- 二维图像与 HSI / MSI 三维数据显示
- Dimension Order: AUTO / HWC / CHW（自动判断可手动覆盖）
- Band Slider + SpinBox 同步切换波段
- Single Band / RGB Composite 两种显示模式
- 归一化: Min-Max / Percentile(2%~98%) / None
- Colormap: gray / viridis / plasma / inferno / magma / jet
- Resize: nearest / bilinear / bicubic（OpenCV 实现）
- 滚轮缩放、拖动平移、双击 Fit
- Pixel Inspector（鼠标移动显示像素值）
- 右键点击像素查看光谱曲线（HSI）

## 项目结构

```text
mat-image-viewer/
├── main.py                  # 程序入口
├── config.py                # 全局默认参数
├── requirements.txt
├── app/                     # GUI 层
│   ├── main_window.py
│   ├── controllers/         # 控制器（GUI 与 Core 之间的桥梁）
│   ├── widgets/             # 界面组件
│   └── dialogs/             # 对话框
├── core/                    # 数据处理层（不依赖 GUI）
│   ├── mat_reader.py        # .mat 读取 (scipy + h5py)
│   ├── mat_parser.py        # 变量解析与统计
│   ├── dimension_detector.py# AUTO / HWC / CHW 判断
│   ├── image_processor.py   # 统一渲染入口
│   ├── normalizer.py        # 归一化
│   └── rgb_composer.py      # RGB 合成
├── models/                  # 数据模型 (ViewerSettings 等)
└── utils/                   # 文件 / 图像工具
```

架构分层: `GUI → Controller → Core → NumPy / SciPy / h5py`

## 网页版（纯浏览器端）

`web/` 提供独立的 React + TypeScript 在线版本，支持 MAT v5 / v7.3、HWC / CHW、RGB 合成、光谱对比、Cine 播放和图像 / ZIP 导出。用户文件只在本机浏览器和 Web Worker 中处理，零后端、零上传。

```bash
cd web
npm ci
npm run dev
```

生产验证使用 `npm run test` 与 `npm run build`。GitHub Pages 工作流位于 `.github/workflows/deploy-web.yml`；在仓库 **Settings → Pages** 将 Source 设为 **GitHub Actions** 后即可部署，发布地址为 `https://ruy9527.github.io/mat-image-viewer/`。详见 [网页版说明](web/README.md)。

## 桌面版快速开始

```bash
pip install -r requirements.txt
python main.py
```

详见 [使用说明](USAGE.md) 与 [打包编译](BUILD.md)。
