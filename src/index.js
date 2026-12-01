import { createRequire } from 'node:module';
import path from 'node:path';
import { acquireSlot, sharedBrowserEndpoint } from './client.js';
export { acquireSlot, ensureBroker, status, stop } from './client.js';

/**
 * Bọc `test` của Playwright:
 *   import { test as base } from '@playwright/test';
 *   export const test = fast(base);
 * - Mỗi test xếp hàng lấy slot toàn máy trước khi chạy (thời gian chờ KHÔNG tính vào timeout của test).
 * - engine: 'chromium' (mặc định) hoặc 'lightpanda' (nhanh và nhẹ hơn, không có screenshot thật; đặt FASTER_E2E_ENGINE).
 * - Chromium nối vào browser server dùng chung thay vì mỗi worker mở một trình duyệt (tắt: { shared: false }).
 */
export function fast(base, opts = {}) {
  const engine = opts.engine || process.env.FASTER_E2E_ENGINE || 'chromium';
  const shared = opts.shared ?? process.env.FASTER_E2E_SHARED !== '0';
  // Với Lightpanda, hàng đợi mặc định tắt: đo thực tế cho thấy nó chỉ làm chậm thêm.
  const queue = opts.queue ?? (process.env.FASTER_E2E_QUEUE ? process.env.FASTER_E2E_QUEUE !== '0' : engine !== 'lightpanda');
  const fixtures = {};
  if (queue) fixtures._e2eSlot = [async ({}, use, testInfo) => {
    const release = await acquireSlot(path.basename(process.cwd()) + ':' + testInfo.title);
    try { await use(); } finally { release(); }
  }, { auto: true, timeout: 30 * 60_000 }];
  if (shared) fixtures.browser = [async ({ playwright, browserName }, use) => {
    if (browserName !== 'chromium') { const b = await playwright[browserName].launch(); await use(b); return b.close(); }
    if (engine === 'lightpanda') { const b = await playwright.chromium.connectOverCDP(await sharedBrowserEndpoint('', '', 'lightpanda')); await use(b); return b.close(); }
    const req = createRequire(path.join(process.cwd(), 'noop.js'));
    const pwCore = req.resolve('playwright-core');
    const { version } = req('playwright-core/package.json');
    const b = await playwright.chromium.connect(await sharedBrowserEndpoint(version, pwCore));
    await use(b); await b.close();
  }, { scope: 'worker', timeout: 60_000 }];
  return base.extend(fixtures);
}

/** Cấu hình khuyến nghị cho agent: headless shell, không video/trace mặc định, tắt animation. */
export const fastUse = { headless: true, video: 'off', trace: 'retain-on-failure', screenshot: 'only-on-failure', contextOptions: { reducedMotion: 'reduce' } };
