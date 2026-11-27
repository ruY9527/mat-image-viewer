import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';

async function openSample(page: Page, name: string) {
  await page.getByLabel('加载内置示例').selectOption(name);
  await expect(page.locator('.image-canvas')).toBeVisible();
  await expect(page.locator('.loading-overlay')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.variable-item [aria-current="true"]')).toBeVisible();
}

test('生产构建通过真实 Worker 渲染三份样本，h5wasm 无加载错误', async ({ page }) => {
  const pageErrors: string[] = [];
  const failedResponses: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) {
      failedResponses.push(`${response.status()} ${response.url()}`);
    }
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '在浏览器中打开科研 MAT 图像' })).toBeVisible();

  await openSample(page, 'demo_hwc.mat');
  await expect(page.locator('.variable-item [aria-current="true"]')).toContainText('HSI');
  await expect(page.locator('.variable-item [aria-current="true"]')).toContainText('64 × 48 × 31');
  await expect(page.locator('.status-bar')).toContainText('HWC');

  await openSample(page, 'demo_chw.mat');
  await expect(page.locator('.variable-item [aria-current="true"]')).toContainText('HSI_CHW');
  await expect(page.locator('.status-bar')).toContainText('CHW');

  await openSample(page, 'demo_v73.mat');
  await expect(page.locator('.variable-item [aria-current="true"]')).toContainText('HSI');
  await expect(page.locator('.file-item.is-active')).toContainText('v7.3');
  await expect(page.locator('.status-bar')).toContainText('HWC');
  expect(pageErrors).toEqual([]);
  expect(failedResponses).toEqual([]);
});

test('像素、光谱、Cine、Resize、PNG 与剪贴板在真实页面可用', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await openSample(page, 'demo_hwc.mat');
  await page.locator('.image-canvas').click();
  await expect(page.locator('.pixel-coordinate strong')).toBeVisible();

  await page.getByRole('button', { name: '多点光谱对比' }).click();
  await page.getByRole('button', { name: '加点', exact: true }).click();
  await expect(page.locator('.spectrum-point')).toHaveCount(1);
  await expect(page.locator('.spectrum-chart')).toBeVisible();
  const csvDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV', exact: true }).click();
  const csv = await csvDownload;
  expect(csv.suggestedFilename()).toBe('spectrum.csv');
  const csvBytes = await readFile((await csv.path())!);
  expect(csvBytes.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  expect(csvBytes.toString('utf8')).toContain('Band,point label,x,y,value');

  const position = await page.locator('.cine-position').textContent();
  await page.getByRole('button', { name: '播放波段' }).click();
  await expect.poll(async () => page.locator('.cine-position').textContent()).not.toBe(position);
  await page.getByRole('button', { name: '暂停波段播放' }).click();

  await page.getByLabel('自动调整输出尺寸').check();
  await page.getByRole('spinbutton', { name: '输出宽度' }).fill('512');
  await page.getByRole('spinbutton', { name: '输出宽度' }).press('Enter');
  await page.getByRole('spinbutton', { name: '输出高度' }).fill('512');
  await page.getByRole('spinbutton', { name: '输出高度' }).press('Enter');
  await expect(page.locator('.status-bar')).toContainText('512 × 512');
  await page.getByRole('button', { name: '适应窗口', exact: true }).click();
  await page.locator('.image-canvas').click();
  await expect(page.locator('.pixel-display-coordinate')).toContainText('(256, 256)');

  await page.getByRole('button', { name: '导出图像', exact: true }).click();
  const pngDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载图像', exact: true }).click();
  const png = await pngDownload;
  const pngBytes = await readFile((await png.path())!);
  expect(pngBytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

  await page.keyboard.press('Control+c');
  await expect(page.locator('.status-bar')).toContainText('当前图像已复制为 PNG');
});

test('嵌套 HDF5 递归发现变量，并可在真实 Worker 中反复选择', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');
  await page.getByLabel('选择 MAT 文件', { exact: true }).setInputFiles('tests/fixtures/nested_v73.mat');
  await expect(page.locator('.image-canvas')).toBeVisible();
  await expect(page.getByRole('button', { name: /science\/deep\/cube/ })).toBeVisible();
  await expect(page.locator('.variable-item [aria-current="true"]')).toContainText('root');
  await expect(page.getByRole('button', { name: /#refs#/ })).toHaveCount(0);

  await page.getByRole('button', { name: /science\/deep\/cube/ }).click();
  await expect(page.locator('.variable-item [aria-current="true"]')).toContainText('science/deep/cube');
  await expect(page.locator('.variable-item [aria-current="true"]')).toContainText('4 × 2 × 3');
  await page.getByRole('button', { name: /^root/ }).click();
  await expect(page.locator('.variable-item [aria-current="true"]')).toContainText('root');
  await page.getByRole('button', { name: /science\/deep\/cube/ }).click();
  await expect(page.locator('.loading-overlay')).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test('v7.3 连续变量切换及完整快捷键在生产页面生效', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await openSample(page, 'demo_v73.mat');
  await page.getByRole('button', { name: /^PAN/ }).click();
  await expect(page.locator('.variable-item [aria-current="true"]')).toContainText('PAN');
  await page.getByRole('button', { name: /^HSI/ }).click();
  await expect(page.locator('.variable-item [aria-current="true"]')).toContainText('HSI');

  await openSample(page, 'demo_hwc.mat');
  await expect(page.locator('.file-item.is-active')).toContainText('demo_hwc.mat');
  await page.locator('.image-canvas').focus();
  await page.keyboard.press('PageUp');
  await expect(page.locator('.file-item.is-active')).toContainText('demo_v73.mat');
  await page.keyboard.press('PageDown');
  await expect(page.locator('.file-item.is-active')).toContainText('demo_hwc.mat');

  const slider = page.getByRole('slider', { name: '波段滑块' });
  const initialBand = Number(await slider.inputValue());
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue(String(Math.min(30, initialBand + 1)));
  await page.keyboard.press('ArrowLeft');
  await expect(slider).toHaveValue(String(initialBand));
  const fitZoom = await page.locator('.zoom-badge').textContent();
  await page.keyboard.press('+');
  await expect(page.locator('.zoom-badge')).not.toHaveText(fitZoom ?? '');
  await page.keyboard.press('0');
  await expect(page.locator('.zoom-badge')).toHaveText(fitZoom ?? '');
  await page.keyboard.press('1');
  await expect(page.locator('.zoom-badge')).toHaveText('100%');
  await page.keyboard.press('Control+s');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: '关闭导出' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.keyboard.press('Control+c');
  await expect(page.locator('.status-bar')).toContainText('当前图像已复制为 PNG');
});

test('RGB 通道标签、悬停探针与右键取谱在真实页面生效', async ({ page }) => {
  await page.goto('/');
  await openSample(page, 'demo_hwc.mat');

  // BUG-03：RGB 的三个通道分别标注真实波段索引，而不是被当成复数拼成字符串。
  const rgbButton = page.getByRole('button', { name: 'RGB', exact: true });
  await rgbButton.click();
  await expect(rgbButton).toHaveAttribute('aria-pressed', 'true');
  const canvas = page.locator('.image-canvas');
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  const labels = page.locator('.pixel-values dt');
  await expect(labels).toHaveCount(3);
  await expect(labels.nth(0)).toHaveText(/^R\[\d+\]$/);
  await expect(labels.nth(1)).toHaveText(/^G\[\d+\]$/);
  await expect(labels.nth(2)).toHaveText(/^B\[\d+\]$/);
  await expect(page.locator('.complex-value')).toHaveCount(0);

  // BUG-06：不按下鼠标也能通过悬停更新探针。
  const before = await page.locator('.pixel-display-coordinate').textContent();
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25);
  await expect(page.locator('.pixel-display-coordinate')).not.toHaveText(before ?? '');

  // BUG-06：右键直接取光谱，面板自动打开并追加一个采样点。
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4);
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.4, { button: 'right' });
  await expect(page.locator('.spectrum-panel')).toBeVisible();
  await expect(page.locator('.spectrum-point')).toHaveCount(1);
  await expect(page.locator('.spectrum-chart')).toBeVisible();
  await expect(page.locator('.spectrum-error')).toHaveCount(0);

  // 同一像元再次右键：给出重复提示而不是静默丢弃。
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.4, { button: 'right' });
  await expect(page.locator('.spectrum-error')).toContainText('已在对比列表中');
});

test('超过 300MB 的本地文件给出桌面版建议，并提供 Release 入口', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: '桌面版' })).toHaveAttribute('href', 'https://github.com/ruY9527/mat-image-viewer/releases');
  await page.getByLabel('选择 MAT 文件', { exact: true }).evaluate(async (input: HTMLInputElement) => {
    // 使用有效小样本模拟大文件元数据，验证提醒阈值而不分配 301MB 内存。
    const bytes = await (await fetch('./samples/demo_hwc.mat')).arrayBuffer();
    const file = new File([bytes], 'large-local.mat', { type: 'application/octet-stream' });
    Object.defineProperty(file, 'size', { value: 301 * 1024 * 1024 });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('.status-bar')).toContainText('超过 300MB');
  await expect(page.locator('.status-bar')).toContainText('大型数据集建议使用桌面版');
});

test('批量导出实际生成含多张 PNG 的 ZIP', async ({ page }) => {
  await page.goto('/');
  await openSample(page, 'demo_hwc.mat');
  await openSample(page, 'demo_chw.mat');
  await expect(page.locator('.file-item')).toHaveCount(2);
  const zipDownload = page.waitForEvent('download', { timeout: 30_000 });
  await page.getByRole('button', { name: '批量 ZIP', exact: true }).click();
  const zip = await zipDownload;
  const entries = unzipSync(await readFile((await zip.path())!));
  const names = Object.keys(entries);
  expect(names).toHaveLength(2);
  for (const name of names) {
    expect(name.endsWith('.png')).toBe(true);
    expect(Array.from(entries[name].subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
  }
});
