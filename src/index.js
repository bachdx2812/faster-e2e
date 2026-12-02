import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireSlot, sharedBrowser } from './client.js';
import { Recorder } from './impact.js';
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

// Launch options a shared server can honour: one server is kept per distinct combination.
// `headless: true`, `timeout` and `slowMo` are fine too (the last two apply on the client side).
// Anything else (headless: false, executablePath, env, proxy, ...) needs a private browser.
const SHAREABLE = ['args', 'channel', 'ignoreDefaultArgs', 'chromiumSandbox'];
const CLIENT_SIDE = ['headless', 'timeout', 'slowMo'];
function shareable(options = {}) {
  if (options.headless === false) return null;
  const out = {};
  for (const [k, v] of Object.entries(options)) {
    if (v === undefined || CLIENT_SIDE.includes(k)) continue;
    if (!SHAREABLE.includes(k)) return null;
    if (!(Array.isArray(v) && v.length === 0)) out[k] = v;
  }
  return out;
}

async function connectShared(browserType, { engine, launchOptions, resolveFrom, slowMo, timeout }) {
  const core = engine === 'lightpanda' ? {} : resolvePlaywrightCore(resolveFrom);
  const { wsEndpoint, release } = await sharedBrowser({ engine, version: core.version, pwCorePath: core.dir, launchOptions });
  try {
    const browser = engine === 'lightpanda' ? await browserType.connectOverCDP(wsEndpoint, { slowMo, timeout })
      : await browserType.connect(wsEndpoint, { slowMo, timeout });
    browser.on('disconnected', release); // also fires on browser.close()
    return browser;
  } catch (e) { release(); throw e; }
}

// Profiles. 'service' (default): DOM-driven web apps. 'game': render-heavy pages (canvas/WebGL games, charts).
// Headless Chromium rasterises on the CPU (SwiftShader) by default, which pins a core per page; the game
// profile switches to the real GPU, and always queues, because unqueued GPU pages stall each other.
export const gameArgs = ['--use-angle=default', '--enable-webgl'];
const profileOf = opts => {
  const profile = opts.profile || process.env.FASTER_E2E_PROFILE || 'service';
  if (profile !== 'service' && profile !== 'game') throw new Error(`faster-e2e: unknown profile "${profile}" (use "service" or "game")`);
  return profile;
};
const withProfile = (options, profile) => profile !== 'game' || options.headless === false ? options
  : { ...options, args: [...gameArgs.filter(a => !(options.args || []).some(b => b.split('=')[0] === a.split('=')[0])), ...(options.args || [])] };

const engineOf = opts => {
  const engine = opts.engine || process.env.FASTER_E2E_ENGINE || 'chromium';
  if (engine !== 'chromium' && engine !== 'lightpanda') throw new Error(`faster-e2e: unknown engine "${engine}" (use "chromium" or "lightpanda")`);
  return engine;
};
const toDir = from => { const p = String(from).startsWith('file:') ? fileURLToPath(from) : String(from); return fs.existsSync(p) && fs.statSync(p).isDirectory() ? p : path.dirname(p); };

/**
 * For scripts that use the Playwright library directly. Drop-in for `chromium.launch(options)`:
 *   const browser = await launch(chromium, { args: [...] });
 * Connects to the shared browser when the options allow it, otherwise launches a private one.
 * `resolveFrom` (a directory, file path or import.meta.url; default: cwd) says where the project's Playwright is installed.
 */
export async function launch(chromium, options = {}, { engine: e, profile, resolveFrom } = {}) {
  const engine = engineOf({ engine: e });
  options = withProfile(options, profileOf({ profile }));
  const launchOptions = shareable(options);
  if (process.env.FASTER_E2E_SHARED === '0' || (!launchOptions && engine !== 'lightpanda')) return chromium.launch(options);
  return connectShared(chromium, { engine, launchOptions, slowMo: options.slowMo, timeout: options.timeout,
    resolveFrom: [...(resolveFrom ? [toDir(resolveFrom)] : []), process.cwd()] });
}

/**
 * Protocol-level access for any tool or language: finds (or starts) the shared browser and holds it.
 * Resolves to { wsEndpoint, cdpEndpoint, release }:
 *  - wsEndpoint:  Playwright protocol for Chromium (`browserType.connect`), CDP WebSocket for Lightpanda.
 *  - cdpEndpoint: http://127.0.0.1:<port> for CDP clients (Puppeteer, connectOverCDP, MCP browser servers).
 *                 Always set for Lightpanda; for Chromium only with `cdp: true`.
 */
export async function endpoint({ engine: e, profile, cdp = false, args = [], resolveFrom } = {}) {
  const engine = engineOf({ engine: e });
  if (engine === 'lightpanda') {
    const { wsEndpoint, release } = await sharedBrowser({ engine });
    return { wsEndpoint, cdpEndpoint: wsEndpoint.replace(/^ws/, 'http'), release };
  }
  const cdpPort = +(process.env.FASTER_E2E_CDP_PORT || 4579);
  const options = withProfile({ args: [...args, ...(cdp ? ['--remote-debugging-port=' + cdpPort] : [])] }, profileOf({ profile }));
  const core = resolvePlaywrightCore([...(resolveFrom ? [toDir(resolveFrom)] : []), process.cwd()]);
  const { wsEndpoint, release } = await sharedBrowser({ engine, version: core.version, pwCorePath: core.dir, launchOptions: shareable(options) });
  return { wsEndpoint, cdpEndpoint: cdp ? 'http://127.0.0.1:' + cdpPort : null, release };
}

/** Runs `fn` while holding one machine-wide slot: `await withSlot(() => playTheGame(page))`. */
export async function withSlot(fn, who = path.basename(process.cwd())) {
  const release = await acquireSlot(who);
  try { return await fn(); } finally { release(); }
}

// A worker runs one test at a time, so "the requests of the current test" can be a module variable.
let recorder, requests = null;
function watch(browser) {
  const note = context => context.on('request', r => requests?.add(r.resourceType() + ' ' + r.url()));
  browser.contexts().forEach(note);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => { const context = await newContext(...args); note(context); return context; };
}

/**
 * Wraps Playwright Test's `test`:
 *   import { test as base } from '@playwright/test';
 *   export const test = fast(base);
 * - queue:  each test waits for a machine-wide slot first. The wait does not count against the test timeout.
 * - shared: Chromium workers connect to one shared headless shell instead of launching their own.
 * - engine: 'chromium' (default) or 'lightpanda' (also FASTER_E2E_ENGINE).
 * - profile: 'service' (default) or 'game' for render-heavy pages (also FASTER_E2E_PROFILE).
 */
export function fast(base, opts = {}) {
  const engine = engineOf(opts), profile = profileOf(opts);
  if (profile === 'game' && engine === 'lightpanda') throw new Error('faster-e2e: Lightpanda does not render, so it cannot run the "game" profile');
  const shared = opts.shared ?? process.env.FASTER_E2E_SHARED !== '0';
  // The queue is off by default with Lightpanda: measured, it made no difference to it.
  const queue = opts.queue ?? (process.env.FASTER_E2E_QUEUE ? process.env.FASTER_E2E_QUEUE !== '0' : engine !== 'lightpanda');
  const fixtures = {};

  // Test impact (see impact.js). Only under `faster-e2e run`, which decides what to skip before the tests start.
  const impact = process.env.FASTER_E2E_IMPACT_PLAN ? (recorder ||= new Recorder(process.env.FASTER_E2E_IMPACT_PLAN)) : null;
  if (impact?.on) fixtures._fasterE2EImpact = [async ({}, use, testInfo) => {
    testInfo.skip(impact.skips(testInfo.testId), 'faster-e2e --affected: nothing this test loads has changed since it passed');
    requests = new Set();
    try { await use(); } finally { const seen = requests; requests = null; await impact.save(testInfo, seen).catch(() => {}); }
  }, { auto: true, timeout: 60_000 }];   // listed before the queue: a skipped test takes no slot

  if (queue) fixtures._fasterE2ESlot = [async ({}, use, testInfo) => {
    const release = await acquireSlot(path.basename(testInfo.config.rootDir) + ': ' + testInfo.title);
    try { await use(); } finally { release(); }
  }, { auto: true, timeout: 30 * 60_000 }]; // own timeout => queue time is not charged to the test

  if (shared || engine === 'lightpanda') fixtures.browser = [async ({ playwright, browserName, headless, channel, launchOptions }, use, workerInfo) => {
    const options = withProfile({ ...launchOptions, headless, ...(channel ? { channel } : {}) }, profile);
    const launchShared = shareable(options);
    // Non-Chromium browsers, and projects whose launch settings a shared server cannot honour
    // (headless: false, proxy, env, ...), get a private browser, exactly as without faster-e2e.
    const browser = browserName !== 'chromium' || (!launchShared && engine !== 'lightpanda')
      ? await playwright[browserName].launch(options)
      : await connectShared(playwright.chromium, { engine, launchOptions: launchShared, slowMo: options.slowMo, resolveFrom: [workerInfo.config.rootDir, process.cwd()] });
    if (impact?.on) watch(browser);
    try { await use(browser); } finally { await browser.close().catch(() => {}); }
  }, { scope: 'worker', timeout: 90_000 }];
  else if (impact?.on) fixtures.browser = [async ({ browser }, use) => { watch(browser); await use(browser); }, { scope: 'worker' }];

  return base.extend(fixtures);
}

/** Recommended `use` settings for agent-run suites: headless shell, no video, artifacts only on failure, no animations. */
export const fastUse = { headless: true, video: 'off', trace: 'retain-on-failure', screenshot: 'only-on-failure', contextOptions: { reducedMotion: 'reduce' } };
