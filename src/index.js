import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { acquireSlot, holdBroker, sharedBrowserEndpoint } from './client.js';
export { acquireSlot, ensureBroker, status, stop } from './client.js';

// Finds the project's playwright-core. It is a transitive dependency, so with strict package
// managers (pnpm) it is only resolvable through @playwright/test -> playwright.
function resolvePlaywrightCore(dirs) {
  for (const dir of dirs) for (const chain of [['@playwright/test', 'playwright'], ['playwright'], []]) {
    try {
      let req = createRequire(path.join(dir, 'noop.js'));
      for (const name of chain) req = createRequire(req.resolve(name + '/package.json'));
      const pkg = req.resolve('playwright-core/package.json');
      return { dir: path.dirname(pkg), version: JSON.parse(fs.readFileSync(pkg, 'utf8')).version };
    } catch {}
  }
  throw new Error('faster-e2e: cannot find playwright-core from ' + dirs.join(', '));
}

/**
 * Wraps Playwright's `test`:
 *   import { test as base } from '@playwright/test';
 *   export const test = fast(base);
 * - queue:  each test waits for a machine-wide slot first. The wait does not count against the test timeout.
 * - shared: Chromium workers connect to one shared headless shell instead of launching their own.
 * - engine: 'chromium' (default) or 'lightpanda' (also FASTER_E2E_ENGINE).
 */
export function fast(base, opts = {}) {
  const engine = opts.engine || process.env.FASTER_E2E_ENGINE || 'chromium';
  if (engine !== 'chromium' && engine !== 'lightpanda') throw new Error(`faster-e2e: unknown engine "${engine}" (use "chromium" or "lightpanda")`);
  const shared = opts.shared ?? process.env.FASTER_E2E_SHARED !== '0';
  // The queue is off by default with Lightpanda: measured, it only made runs slower.
  const queue = opts.queue ?? (process.env.FASTER_E2E_QUEUE ? process.env.FASTER_E2E_QUEUE !== '0' : engine !== 'lightpanda');
  const fixtures = {};

  if (queue) fixtures._fasterE2ESlot = [async ({}, use, testInfo) => {
    const release = await acquireSlot(path.basename(testInfo.config.rootDir) + ': ' + testInfo.title);
    try { await use(); } finally { release(); }
  }, { auto: true, timeout: 30 * 60_000 }]; // own timeout => queue time is not charged to the test

  if (shared || engine === 'lightpanda') fixtures.browser = [async ({ playwright, browserName, headless, channel, launchOptions }, use, workerInfo) => {
    // A shared server cannot honour per-project launch settings, so those projects (and non-Chromium
    // browsers) get a private browser, exactly as without faster-e2e.
    const custom = !!channel || headless === false || Object.keys(launchOptions || {}).length > 0;
    let browser, release = () => {};
    if (browserName !== 'chromium' || (custom && engine !== 'lightpanda')) {
      browser = await playwright[browserName].launch({ ...launchOptions, headless, ...(channel ? { channel } : {}) });
    } else {
      release = await holdBroker();
      try {
        if (engine === 'lightpanda') browser = await playwright.chromium.connectOverCDP(await sharedBrowserEndpoint('', '', 'lightpanda'));
        else {
          const core = resolvePlaywrightCore([workerInfo.config.rootDir, process.cwd()]);
          browser = await playwright.chromium.connect(await sharedBrowserEndpoint(core.version, core.dir));
        }
      } catch (e) { release(); throw e; }
    }
    try { await use(browser); } finally { await browser.close().catch(() => {}); release(); }
  }, { scope: 'worker', timeout: 90_000 }];

  return base.extend(fixtures);
}

/** Recommended `use` settings for agent-run suites: headless shell, no video, artifacts only on failure, no animations. */
export const fastUse = { headless: true, video: 'off', trace: 'retain-on-failure', screenshot: 'only-on-failure', contextOptions: { reducedMotion: 'reduce' } };
