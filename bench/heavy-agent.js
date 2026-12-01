// One "agent" driving a render-heavy page with the Playwright library (no Playwright Test).
// MODE=private (chromium.launch per agent) | shared (faster-e2e launch()); QUEUE=1 wraps each run in a slot.
import { chromium } from 'playwright';
import { launch, withSlot } from '../src/index.js';
const { MODE = 'private', QUEUE, PROFILE, BASE, READY, RUNS = '3', MEASURE_MS = '3000', ARGS } = process.env;
const options = { headless: true, ...(ARGS ? { args: ARGS.split(' ') } : {}) };
const t0 = performance.now();
const browser = MODE === 'shared' ? await launch(chromium, options, { resolveFrom: import.meta.url, profile: PROFILE }) : await chromium.launch(options);
const startup = performance.now() - t0;
const fps = [], boot = [];
const once = async () => {
  const s = performance.now();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.__frames = 0; const tick = () => { window.__frames++; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await page.goto(BASE);
  if (READY) await page.locator(READY).first().waitFor({ state: 'attached', timeout: 60_000 });
  boot.push(performance.now() - s);
  const f0 = await page.evaluate(() => window.__frames), m0 = performance.now();
  for (let i = 0; i < 5; i++) { await page.mouse.click(960 + i * 20, 540 + i * 10); await page.waitForTimeout(+MEASURE_MS / 5); }
  const f1 = await page.evaluate(() => window.__frames);
  fps.push((f1 - f0) / ((performance.now() - m0) / 1000));
  await ctx.close();
};
for (let i = 0; i < +RUNS; i++) await (QUEUE ? withSlot(once, 'heavy') : once());
await browser.close();
console.log(JSON.stringify({ startup, total: performance.now() - t0, fps, boot }));
