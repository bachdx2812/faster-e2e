import { test as base, expect, chromium } from '@playwright/test';
import { fast, launch, withSlot, status, endpoint } from '../../src/index.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const page1 = 'data:text/html,<h1>ok</h1><canvas></canvas>';
const service = fast(base);
const game = fast(base, { profile: 'game' });
const unqueued = fast(base, { queue: false });

service('service profile: shared browser, queued', async ({ page, browser }) => {
  await page.goto(page1);
  await expect(page.locator('h1')).toHaveText('ok');
  const s = await status();
  expect(s.active).toBeGreaterThanOrEqual(1);                 // this test holds a slot
  expect(s.active).toBeLessThanOrEqual(s.slots);
  expect(s.browsers.find(b => b.key.endsWith(' {}'))?.holders).toBeGreaterThanOrEqual(1);
  expect(browser.isConnected()).toBe(true);
});

for (let i = 0; i < 6; i++) service(`never more than SLOTS tests at once (${i})`, async ({ page }) => {
  await page.goto(page1);
  await page.waitForTimeout(300);
  const s = await status();
  expect(s.active).toBeLessThanOrEqual(2);
});

game('game profile: a shared browser launched with GPU flags', async ({ page }) => {
  await page.goto(page1);
  const s = await status();
  expect(s.browsers.some(b => b.key.includes('--use-angle=default') && b.holders >= 1)).toBe(true);
  expect(await page.evaluate(() => !!document.querySelector('canvas').getContext('2d'))).toBe(true);
});

unqueued('queue: false takes no slot', async ({ page }) => {
  await page.goto(page1);
  expect((await status()).waiting).not.toContain('unqueued');
  await expect(page.locator('h1')).toBeVisible();
});

base('launch(): shared when options allow, private otherwise', async () => {
  const shared = await launch(chromium, { headless: true, args: ['--lang=vi'] }, { resolveFrom: import.meta.url });
  const key = b => b.key.includes('--lang=vi');
  expect((await status()).browsers.find(key)?.holders).toBe(1);
  const p = await (await shared.newContext()).newPage();
  await p.goto(page1);
  expect(await withSlot(() => p.textContent('h1'))).toBe('ok');
  const priv = await launch(chromium, { headless: true, env: { ...process.env } }, { resolveFrom: import.meta.url });
  // No shared server was started for it. (Counting servers would race with the other tests running in parallel.)
  expect((await status()).browsers.some(b => b.key.includes('"env"'))).toBe(false);
  expect(priv.isConnected()).toBe(true);
  await priv.close(); await shared.close();
  await expect.poll(async () => (await status()).browsers.find(key)?.holders ?? 0).toBe(0);
});

base('rejects unknown engine and profile', () => {
  expect(() => fast(base, { engine: 'firefox' })).toThrow(/unknown engine/);
  expect(() => fast(base, { profile: 'fps' })).toThrow(/unknown profile/);
  expect(() => fast(base, { profile: 'game', engine: 'lightpanda' })).toThrow(/does not render/);
});

base('endpoint(): Playwright and CDP endpoints for any client', async () => {
  const e = await endpoint({ cdp: true, resolveFrom: import.meta.url });
  expect(e.wsEndpoint).toMatch(/^ws:\/\//);
  const viaPlaywright = await chromium.connect(e.wsEndpoint);
  const viaCdp = await chromium.connectOverCDP(e.cdpEndpoint);
  expect(viaCdp.version()).toBe(viaPlaywright.version());   // the same browser, two protocols
  const p = await (await viaCdp.newContext()).newPage();
  await p.goto(page1);
  expect(await p.textContent('h1')).toBe('ok');
  expect((await (await fetch(e.cdpEndpoint + '/json/version')).json()).webSocketDebuggerUrl).toMatch(/^ws:/);
  await viaCdp.close(); await viaPlaywright.close(); e.release();
});

base('the shared browser refuses a client that expects another engine', async () => {
  const e = await endpoint({ resolveFrom: import.meta.url });
  try {
    // What a Firefox or WebKit project sends when PW_TEST_CONNECT_WS_ENDPOINT points it here.
    await expect(chromium.connect(e.wsEndpoint, { headers: { 'x-playwright-browser': 'webkit' } }))
      .rejects.toThrow(/shared browser is Chromium.*asked for webkit/s);
    const ok = await chromium.connect(e.wsEndpoint);
    expect(ok.browserType().name()).toBe('chromium');
    await ok.close();
  } finally { e.release(); }
});

base('run --affected skips the tests whose pages have not changed', async () => {
  base.setTimeout(120_000);
  // A project of its own: test impact works per git checkout.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fe2e-affected-')));
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  try {
    fs.symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'node_modules'));
    fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules\n');
    fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
    for (const n of ['a', 'b']) fs.writeFileSync(path.join(root, n + '.html'), `<h1>${n}</h1>`);
    fs.writeFileSync(path.join(root, 'pages.spec.js'), `
      import { test as base, expect } from '@playwright/test';
      import { fast } from ${JSON.stringify(path.join(repo, 'src/index.js'))};
      const test = fast(base);
      test('page a', async ({ page }) => { await page.goto('file://${root}/a.html'); await expect(page.locator('h1')).toHaveText('a'); });
      test('page b, in a context of its own', async ({ browser }) => {
        const context = await browser.newContext(), page = await context.newPage();
        await page.goto('file://${root}/b.html'); await expect(page.locator('h1')).toHaveText('b'); await context.close();
      });`);
    fs.writeFileSync(path.join(root, 'playwright.config.js'), `export default { reporter: 'line', workers: 1, use: { headless: true } };`);
    const sh = (cmd, ...args) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', timeout: 60_000 });
    sh('git', 'init', '-q'); sh('git', 'add', '-A'); sh('git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'init');
    const run = (...flags) => { const r = sh(process.execPath, path.join(repo, 'bin/faster-e2e.js'), 'run', ...flags, '--', process.execPath, path.join(repo, 'node_modules/@playwright/test/cli.js'), 'test'); return r.stdout + r.stderr; };
    expect(run()).toMatch(/2 passed/);                      // recorded
    const second = run('--affected');
    expect(second).toMatch(/2 skipped/);
    expect(second).not.toMatch(/\d passed/);
    fs.writeFileSync(path.join(root, 'b.html'), '<h1>b</h1><p>new</p>');
    const third = run('--affected');
    expect(third).toMatch(/1 of 2 recorded tests run again.*Changed: b\.html/);
    expect(third).toMatch(/1 skipped/);
    expect(third).toMatch(/1 passed/);
    expect(run()).toMatch(/2 passed/);                      // without the flag everything runs
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
