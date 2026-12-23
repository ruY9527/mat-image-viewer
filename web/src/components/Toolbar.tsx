import { useEffect, useRef } from 'react';
import { Activity, Columns2, Copy, Database, Download, FolderOpen, Images, Maximize2, Package, Scan, SquareDashedMousePointer, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { availableSamples } from '../utils/fileSelection';
import { readerRegistry } from '../core/readers/registry';

const FILE_ACCEPT = readerRegistry.fileDialogAccept();
const FORMAT_HINT = 'MAT / NPY / NPZ / HDF5 / TIFF / ENVI';

interface ToolbarProps {
  openRequest: number;
  folderRequest: number;
  canExport: boolean;
  onFiles: (files: File[]) => void;
  onSample: (name: string) => void;
  onFit: () => void;
  onActual: () => void;
  onZoom: (factor: number) => void;
  onCopy?: () => void;
  onExport?: () => void;
  onBatch?: () => void;
  onSpectrum?: () => void;
  spectrumOpen?: boolean;
  onCompare?: () => void;
  compareOpen?: boolean;
  onToggleInset?: () => void;
  insetActive?: boolean;
  insetCount?: number;
  onClearInsets?: () => void;
}

export function Toolbar(props: ToolbarProps) {
  const fileInput = useRef<HTMLInputElement | null>(null);
  const folderInput = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (props.openRequest > 0) fileInput.current?.click();
  }, [props.openRequest]);
  useEffect(() => {
    if (props.folderRequest > 0) folderInput.current?.click();
  }, [props.folderRequest]);

  return (
    <header className="toolbar">
      <div className="brand" aria-label="MAT Image Viewer">
        <span className="brand-mark"><Images size={19} /></span>
        <span><strong>MAT Image Viewer</strong><small>Browser Workbench · v{__APP_VERSION__}</small></span>
      </div>
      <div className="toolbar-group" aria-label="文件操作">
        <button className="button button-primary" onClick={() => fileInput.current?.click()} title={`打开 ${FORMAT_HINT} 文件 (Ctrl+O)`}>
          <FolderOpen size={16} /><span>打开文件</span>
        </button>
        <button className="button button-secondary" onClick={() => folderInput.current?.click()} title={`选择包含 ${FORMAT_HINT} 的文件夹 (Ctrl+Shift+O)`}>
          <Database size={16} /><span>文件夹</span>
        </button>
        <input ref={fileInput} className="visually-hidden" type="file" accept={FILE_ACCEPT} multiple aria-label="选择 MAT 文件"
          onChange={(event) => { props.onFiles(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
        <input ref={(node) => { folderInput.current = node; node?.setAttribute('webkitdirectory', ''); }} className="visually-hidden"
          type="file" accept={FILE_ACCEPT} multiple aria-label="选择 MAT 文件夹"
          onChange={(event) => { props.onFiles(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
        <label className="sample-select">
          <span className="visually-hidden">加载内置示例</span>
          <select defaultValue="" onChange={(event) => { if (event.target.value) props.onSample(event.target.value); event.target.value = ''; }}>
            <option value="" disabled>内置示例</option>
            {availableSamples().map((name) => <option value={name} key={name}>{name}</option>)}
          </select>
        </label>
      </div>
      <div className="toolbar-group view-actions" aria-label="视图操作">
        <button className="icon-button" onClick={props.onFit} disabled={!props.canExport} title="适应窗口 (F / 0)" aria-label="适应窗口"><Maximize2 size={17} /></button>
        <button className="icon-button" onClick={props.onActual} disabled={!props.canExport} title="实际像素 (1)" aria-label="实际像素"><Scan size={17} /></button>
        <button className="icon-button" onClick={() => props.onZoom(1.25)} disabled={!props.canExport} title="放大 (+)" aria-label="放大"><ZoomIn size={17} /></button>
        <button className="icon-button" onClick={() => props.onZoom(0.8)} disabled={!props.canExport} title="缩小 (-)" aria-label="缩小"><ZoomOut size={17} /></button>
      </div>
      <div className="toolbar-spacer" />
      <span className="privacy-badge" title="文件只在此浏览器标签页内解析">100% 本地 · 零上传</span>
      <a className="desktop-link" href="https://github.com/ruY9527/mat-image-viewer/releases" target="_blank" rel="noreferrer" title="大型数据集建议使用桌面版">
        <Download size={13} /><span>桌面版</span>
      </a>
      {(props.onCopy || props.onExport || props.onBatch) && <div className="toolbar-group" aria-label="分析与导出操作">
        {props.onCompare && <button className={`icon-button ${props.compareOpen ? 'is-active' : ''}`} onClick={props.onCompare} disabled={!props.canExport} title="双图对比 (Shift+C)" aria-label="双图对比" aria-pressed={props.compareOpen}><Columns2 size={16} /></button>}
        {props.onToggleInset && <button className={`icon-button ${props.insetActive ? 'is-active' : ''}`} onClick={props.onToggleInset} disabled={!props.canExport} title="局部放大框 (I)" aria-label="局部放大框" aria-pressed={props.insetActive}><SquareDashedMousePointer size={16} /></button>}
        {props.onClearInsets && (props.insetCount ?? 0) > 0 && <button className="icon-button" onClick={props.onClearInsets} title="清空放大框" aria-label="清空放大框"><Trash2 size={15} /></button>}
        {props.onSpectrum && <button className={`icon-button ${props.spectrumOpen ? 'is-active' : ''}`} onClick={props.onSpectrum} disabled={!props.canExport} title="多点光谱对比" aria-label="多点光谱对比" aria-pressed={props.spectrumOpen}><Activity size={16} /></button>}
        {props.onCopy && <button className="icon-button" onClick={props.onCopy} disabled={!props.canExport} title="复制图像 (C)" aria-label="复制图像"><Copy size={16} /></button>}
        {props.onExport && <button className="button button-secondary" onClick={props.onExport} disabled={!props.canExport}><Download size={16} /><span>导出图像</span></button>}
        {props.onBatch && <button className="button button-secondary" onClick={props.onBatch} disabled={props.canExport === false}><Package size={16} /><span>批量 ZIP</span></button>}
      </div>}
    </header>
  );
}
