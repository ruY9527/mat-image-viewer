import { Trash2 } from 'lucide-react';
import { useViewerStore } from '../store/viewerStore';

function formatMegabytes(bytes: number): string {
  const megabytes = Math.max(0, bytes) / (1024 * 1024);
  return megabytes.toFixed(megabytes < 10 ? 2 : 1);
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : String(error);
}

export function StatusBar() {
  const loading = useViewerStore((state) => state.loading);
  const error = useViewerStore((state) => state.error);
  const notice = useViewerStore((state) => state.notice);
  const result = useViewerStore((state) => state.result);
  const cacheBytes = useViewerStore((state) => state.cacheBytes);
  const fileCount = useViewerStore((state) => state.files.length);
  const cacheLimitBytes = useViewerStore((state) => state.cacheLimitBytes);
  const clearCache = useViewerStore((state) => state.clearCache);

  const message = error
    ? `错误：${errorText(error)}`
    : loading
      ? '正在处理数据…'
      : notice || (result ? '图像渲染完成' : '就绪');

  return (
    <footer className="status-bar">
      <div
        className="status-message"
        role={error ? 'alert' : 'status'}
        aria-live={error ? 'assertive' : 'polite'}
      >
        {message}
      </div>

      {result && (
        <div className="cache-info" aria-label="图像尺寸与布局">
          <span>
            {result.sourceWidth} × {result.sourceHeight} → {result.raster.width} × {result.raster.height}
          </span>
          <span>
            布局：{result.layout}{result.frames > 1 ? ` (N=${result.frames}, C=${result.view.channels})` : ''}
          </span>
          {result.frames > 1 && <span>Frame {result.frame} / {result.frames}</span>}
        </div>
      )}

      <div className="cache-info">
        <span>
          缓存 {formatMegabytes(cacheBytes)} / {formatMegabytes(cacheLimitBytes)} MB
        </span>
        <button
          type="button"
          className="button button-secondary"
          disabled={fileCount === 0}
          title="清空全部已导入文件与缓存（原始本地文件不受影响）"
          onClick={() => clearCache()}
        >
          <Trash2 size={14} aria-hidden="true" />
          清理缓存
        </button>
      </div>
    </footer>
  );
}
