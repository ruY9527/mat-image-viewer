import { useCallback, useEffect, useRef, useState } from 'react';
import { FileBox, FlaskConical } from 'lucide-react';
import { CineMode } from './components/CineMode';
import { Colorbar } from './components/Colorbar';
import { ComparePanel } from './components/ComparePanel';
import { CompareViewer, type CompareViewerHandle } from './components/CompareViewer';
import { ExportDialog } from './components/ExportDialog';
import { FileDropzone } from './components/FileDropzone';
import { ImageViewer, type ImageViewerHandle } from './components/ImageViewer';
import { ParameterPanel } from './components/ParameterPanel';
import { PixelInspector } from './components/PixelInspector';
import { SpectrumPanel } from './components/SpectrumPanel';
import { StatusBar } from './components/StatusBar';
import { Toolbar } from './components/Toolbar';
import { VariablePanel } from './components/VariablePanel';
import { useViewerStore } from './store/viewerStore';
import { copyImageToClipboard, exportFilesToZip } from './core/exporters';
import { downloadBlob } from './utils/download';
import { filterSupportedFiles, loadSample, selectLocalFiles } from './utils/fileSelection';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function App() {
  const viewer = useRef<ImageViewerHandle>(null);
  const compareViewer = useRef<CompareViewerHandle>(null);
  const [openRequest, setOpenRequest] = useState(0);
  const [folderRequest, setFolderRequest] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  // 光谱面板的开关放在 store 里，右键取谱时核心状态可以直接打开它。
  const spectrumOpen = useViewerStore((state) => state.spectrumOpen);
  const setSpectrumOpen = useViewerStore((state) => state.setSpectrumOpen);
  const compareEnabled = useViewerStore((state) => state.compare.enabled);
  const toggleCompare = useViewerStore((state) => state.toggleCompare);
  const activeTool = useViewerStore((state) => state.activeTool);
  const setActiveTool = useViewerStore((state) => state.setActiveTool);
  const insets = useViewerStore((state) => state.insets);
  const clearInsets = useViewerStore((state) => state.clearInsets);
  const files = useViewerStore((state) => state.files);
  const currentFileId = useViewerStore((state) => state.currentFileId);
  const result = useViewerStore((state) => state.result);
  const loading = useViewerStore((state) => state.loading);
  const settings = useViewerStore((state) => state.settings);
  const selectFile = useViewerStore((state) => state.selectFile);
  const loadFiles = useViewerStore((state) => state.loadFiles);
  const updateSettings = useViewerStore((state) => state.updateSettings);
  const clearInspection = useViewerStore((state) => state.clearInspection);

  const fitActive = useCallback(() => {
    if (compareEnabled) compareViewer.current?.fit();
    else viewer.current?.fit();
  }, [compareEnabled]);
  const actualActive = useCallback(() => {
    if (!compareEnabled) viewer.current?.actualSize();
  }, [compareEnabled]);
  const zoomActive = useCallback((factor: number) => {
    if (compareEnabled) compareViewer.current?.zoom(factor);
    else viewer.current?.zoom(factor);
  }, [compareEnabled]);

  const reportError = useCallback((message: string) => {
    useViewerStore.setState({ error: message, loading: false, loadingName: null });
  }, []);

  const handleFiles = useCallback(async (selected: File[]) => {
    try {
      const dataFiles = filterSupportedFiles(selected);
      if (dataFiles.length === 0) {
        reportError('所选内容中没有支持的文件：MAT、NPY、NPZ、HDF5、TIFF 或 ENVI（.hdr 与同名数据文件）。');
        return;
      }
      const totalBytes = dataFiles.reduce((total, file) => total + file.size, 0);
      const cacheLimit = useViewerStore.getState().cacheLimitBytes;
      const notices: string[] = [];
      if (dataFiles.some((file) => file.size > 300 * 1024 * 1024)) {
        notices.push('包含超过 300MB 的文件：仍可尝试本地解析，大型数据集建议使用桌面版。');
      }
      if (totalBytes > cacheLimit) {
        notices.push(`本批文件合计 ${formatBytes(totalBytes)}，将逐份解析并按 LRU 淘汰；导出时保留可重新加载的文件。`);
      }
      await loadFiles(selectLocalFiles(dataFiles), notices.length > 0 ? { notice: notices.join(' ') } : undefined);
    } catch (error) {
      reportError(`本地文件读取失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [loadFiles, reportError]);

  const handleSample = useCallback(async (name: string) => {
    try {
      await loadFiles([await loadSample(name)]);
    } catch (error) {
      reportError(error instanceof Error ? error.message : String(error));
    }
  }, [loadFiles, reportError]);

  const handleCopy = useCallback(async () => {
    if (!result) return;
    try {
      await copyImageToClipboard(result, settings.colormap);
      useViewerStore.setState({ notice: '当前图像已复制为 PNG', error: null });
    } catch (error) {
      reportError(`复制失败：${error instanceof Error ? error.message : String(error)}。请检查浏览器剪贴板权限。`);
    }
  }, [result, settings.colormap, reportError]);

  const handleBatch = useCallback(async () => {
    const state = useViewerStore.getState();
    if (state.files.length === 0 || state.loading) return;
    useViewerStore.setState({ loading: true, loadingName: '准备批量导出', error: null, notice: null });
    try {
      const exported = await exportFilesToZip(
        state.files,
        state.currentFileId,
        state.currentVariableName,
        state.settings,
        (_done, _total, name) => useViewerStore.setState({ loadingName: `正在打包 ${name}` }),
      );
      downloadBlob(exported.blob, `mat-images-${new Date().toISOString().slice(0, 10)}.zip`);
      useViewerStore.setState({
        loading: false,
        loadingName: null,
        notice: `已打包 ${state.files.length - exported.failures.length} 张图像${exported.failures.length ? `；${exported.failures.length} 个失败` : ''}`,
        error: exported.failures.length ? exported.failures.join('；') : null,
      });
    } catch (error) {
      useViewerStore.setState({ loading: false, loadingName: null, error: `批量导出失败：${error instanceof Error ? error.message : String(error)}` });
    } finally {
      // 导出核心可能按需加载未选中的 v7.3 变量；完成后立即重算并淘汰真实字节。
      useViewerStore.getState().reconcileCache();
      useViewerStore.setState({ loading: false, loadingName: null });
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 'o') {
        event.preventDefault();
        if (event.shiftKey) setFolderRequest((value) => value + 1);
        else setOpenRequest((value) => value + 1);
        return;
      }
      if (event.shiftKey && key === 'c' && result) {
        event.preventDefault();
        toggleCompare();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (key === 's' || key === 'c') && result) {
        event.preventDefault();
        if (key === 's') setExportOpen(true);
        else void handleCopy();
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.matches('input, select, textarea') || event.ctrlKey || event.metaKey || event.altKey) return;
      if (key === 'f' || key === '0') { event.preventDefault(); viewer.current?.fit(); }
      else if (key === '1') { event.preventDefault(); viewer.current?.actualSize(); }
      else if (key === '+' || key === '=') { event.preventDefault(); viewer.current?.zoom(1.25); }
      else if (key === '-') { event.preventDefault(); viewer.current?.zoom(0.8); }
      else if (key === 'escape') { setExportOpen(false); clearInspection(); }
      else if (key === 'c' && result) { event.preventDefault(); void handleCopy(); }
      else if (key === ' ' && result) { event.preventDefault(); window.dispatchEvent(new Event('mat:cine-toggle')); }
      else if ((key === 'arrowleft' || key === 'arrowright') && result) {
        event.preventDefault();
        const delta = key === 'arrowleft' ? -1 : 1;
        if (event.shiftKey) {
          const frame = Math.max(0, Math.min(
            result.view.frames - 1, settings.frame_index + delta,
          ));
          if (result.view.frames > 1) updateSettings({ frame_index: frame });
        } else {
          const band = Math.max(0, Math.min(result.view.channels - 1, settings.band_index + delta));
          updateSettings({ band_index: band });
        }
      } else if ((key === 'pageup' || key === 'pagedown') && files.length > 1) {
        event.preventDefault();
        const index = files.findIndex((file) => file.id === currentFileId);
        const delta = key === 'pageup' ? -1 : 1;
        const next = Math.max(0, Math.min(files.length - 1, Math.max(0, index) + delta));
        if (files[next].id !== currentFileId) void selectFile(files[next].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearInspection, currentFileId, files, handleCopy, result, selectFile, settings.band_index, settings.frame_index, toggleCompare, updateSettings]);

  return (
    <FileDropzone onFiles={handleFiles} onError={reportError}>
      <div className="app-shell">
        <Toolbar
          openRequest={openRequest}
          folderRequest={folderRequest}
          canExport={Boolean(result) && !loading}
          onFiles={handleFiles}
          onSample={handleSample}
          onFit={fitActive}
          onActual={actualActive}
          onZoom={zoomActive}
          onCompare={() => toggleCompare()}
          compareOpen={compareEnabled}
          onToggleInset={() => setActiveTool(activeTool === 'inset' ? 'pan' : 'inset')}
          insetActive={activeTool === 'inset'}
          insetCount={insets.length}
          onClearInsets={clearInsets}
          onCopy={() => void handleCopy()}
          onExport={() => setExportOpen(true)}
          onBatch={() => void handleBatch()}
          onSpectrum={() => setSpectrumOpen(!spectrumOpen)}
          spectrumOpen={spectrumOpen}
        />
        <div className="workbench">
          <aside className="sidebar sidebar-left" aria-label="文件与变量">
            <section className="panel-section file-section">
              <div className="panel-title"><span><FileBox size={14} />文件</span><span className="tag">{files.length}</span></div>
              {files.length === 0 ? <p className="muted">拖入文件，或加载内置示例。</p> : <div className="file-list">
                {files.map((file) => <button key={file.id} className={`file-item ${file.id === currentFileId ? 'is-active' : ''}`}
                  onClick={() => void selectFile(file.id)} aria-current={file.id === currentFileId ? 'true' : undefined}>
                  <span className="file-item-name" title={file.path ?? file.name}>{file.name}</span>
                  <span className="file-meta"><span>{file.format}</span><span>{formatBytes(file.size)}</span></span>
                </button>)}
              </div>}
            </section>
            <VariablePanel />
            <div className="local-note"><FlaskConical size={14} /><span>本地解析<br /><small>不上传，不写入服务器</small></span></div>
          </aside>
          <section className="center-workspace">
            {compareEnabled
              ? <CompareViewer ref={compareViewer} />
              : <ImageViewer ref={viewer} onOpen={() => setOpenRequest((value) => value + 1)} />}
            {!compareEnabled && settings.show_colorbar && <Colorbar />}
            {spectrumOpen && <SpectrumPanel onClose={() => setSpectrumOpen(false)} />}
          </section>
          <aside className="sidebar sidebar-right" aria-label="显示参数与像素">
            <ComparePanel />
            <ParameterPanel />
            <PixelInspector />
            <CineMode />
          </aside>
        </div>
        <StatusBar />
        {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
      </div>
    </FileDropzone>
  );
}
