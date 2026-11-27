/** 通过临时下载链接触发浏览器保存，并立即回收 DOM 与对象 URL。 */
export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('当前浏览器不支持文件下载');
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}

export function downloadText(
  text: string,
  filename: string,
  mimeType = 'text/plain;charset=utf-8',
): void {
  // Excel 等工具需要 BOM 才能稳定识别 UTF-8 中文 CSV。
  const prefix = /^text\/csv(?:;|$)/i.test(mimeType) ? '\uFEFF' : '';
  downloadBlob(new Blob([prefix, text], { type: mimeType }), filename);
}
