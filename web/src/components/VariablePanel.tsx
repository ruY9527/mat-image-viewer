import { LoaderCircle } from 'lucide-react';
import { detectLayout } from '../core/dimensionDetector';
import { useViewerStore } from '../store/viewerStore';
import {
  elementCount,
  variableBytes,
  type MatVariable,
} from '../types/mat';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return '未知';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 ? 0 : value < 10 ? 2 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

function displayBytes(variable: MatVariable): { text: string; estimated: boolean } {
  if (variable.data) {
    return { text: formatBytes(variableBytes(variable)), estimated: false };
  }
  const match = /(\d+)$/.exec(variable.dtype);
  if (!match) return { text: '字节未知', estimated: false };
  const bytes = elementCount(variable.shape) * Number(match[1]) / 8;
  return { text: formatBytes(bytes), estimated: true };
}

function imageSupport(variable: MatVariable): { supported: boolean; reason: string } {
  const annotated = (variable as MatVariable & { image_like?: boolean }).image_like;
  try {
    detectLayout(variable.shape);
    return annotated === false
      ? { supported: false, reason: '该变量未标记为可显示图像，仅显示 2D / 3D 数值数组。' }
      : { supported: true, reason: '' };
  } catch (error) {
    return {
      supported: false,
      reason: error instanceof Error ? error.message : '该变量的维度不适用于图像显示。',
    };
  }
}

export function VariablePanel() {
  const currentFile = useViewerStore(
    (state) => state.files.find((file) => file.id === state.currentFileId) ?? null,
  );
  const currentVariableName = useViewerStore((state) => state.currentVariableName);
  const loading = useViewerStore((state) => state.loading);
  const selectVariable = useViewerStore((state) => state.selectVariable);

  return (
    <section className="panel" aria-labelledby="variable-panel-title" aria-busy={loading}>
      <div className="panel-section">
        <h2 className="panel-title" id="variable-panel-title">变量</h2>
        {loading && (
          <p className="status-message" role="status">
            <LoaderCircle className="spin" size={14} aria-hidden="true" />
            正在加载变量数据…
          </p>
        )}
      </div>

      {!currentFile ? (
        <p className="status-message">尚未选择 MAT 文件。</p>
      ) : currentFile.variables.length === 0 ? (
        <p className="status-message">当前文件没有变量。</p>
      ) : (
        <div className="variable-list" role="list" aria-label={`${currentFile.name} 的变量`}>
          {currentFile.variables.map((variable) => {
            const support = imageSupport(variable);
            const current = variable.name === currentVariableName;
            const bytes = displayBytes(variable);
            const shape = variable.shape.length > 0 ? variable.shape.join(' × ') : '标量';
            const byteText = `${bytes.estimated ? '约 ' : ''}${bytes.text}`;
            return (
              <div className="variable-item" role="listitem" key={variable.name}>
                <button
                  type="button"
                  className={current ? 'button' : 'button button-secondary'}
                  disabled={!support.supported || loading}
                  aria-current={current ? 'true' : undefined}
                  title={support.supported ? variable.name : support.reason}
                  onClick={() => void selectVariable(variable.name)}
                >
                  <span>{variable.name}</span>
                  <small>
                    {shape} · {variable.dtype} · {byteText}
                  </small>
                  {!support.supported && <small>{support.reason}</small>}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
