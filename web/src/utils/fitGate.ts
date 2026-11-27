/**
 * BUG-05：ImageViewer 自动 Fit 的去重闸门。
 *
 * 自动 Fit 只在「显示目标」真正变化时触发一次：
 * 目标 = 文件 + 变量 + 渲染源尺寸。这样既能等到 `result` 就绪后可靠 Fit，
 * 又不会因为调色板、波段、归一化等参数微调而重置用户的缩放与平移。
 */
export interface FitGate {
  /** 显示目标未变化时返回 false，调用方应跳过自动 Fit。 */
  shouldFit: (key: string | null) => boolean;
  /** 明示重置（例如切换文件前）以便下一次一定 Fit。 */
  reset: () => void;
  current: () => string | null;
}

export function displayTargetKey(
  fileId: string | null,
  variableName: string | null,
  sourceWidth?: number,
  sourceHeight?: number,
): string | null {
  if (!fileId || !variableName) return null;
  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight)) return null;
  if (!sourceWidth || !sourceHeight || sourceWidth <= 0 || sourceHeight <= 0) return null;
  return `${fileId}:${variableName}:${sourceWidth}x${sourceHeight}`;
}

export function createFitGate(): FitGate {
  let applied: string | null = null;
  return {
    shouldFit(key) {
      if (!key) {
        applied = null;
        return false;
      }
      if (applied === key) return false;
      applied = key;
      return true;
    },
    reset() { applied = null; },
    current() { return applied; },
  };
}
