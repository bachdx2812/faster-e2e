// One "agent": runs TESTS tests. MODE=shell|chrome (launches its own browser) | shared (connects to a shared browser server) | lp (Lightpanda)
import { chromium } from 'playwright';
import { runFlow } from './flow.js';
const { MODE, WS, BASE, TESTS = '5' } = process.env;
const t0 = performance.now();
const browser = MODE === 'lp' ? await chromium.connectOverCDP('ws://127.0.0.1:9333') : MODE === 'shared' ? await chromium.connect(WS)
  : await chromium.launch(MODE === 'chrome' ? { channel: 'chromium', headless: true } : { headless: true });
const tReady = performance.now();
const durs = [];
for (let i = 0; i < +TESTS; i++) {
  const s = performance.now();
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await runFlow(page, BASE); await ctx.close();
  durs.push(performance.now() - s);
}
await browser.close();
console.log(JSON.stringify({ startup: tReady - t0, total: performance.now() - t0, maxTest: Math.max(...durs), avgTest: durs.reduce((a, b) => a + b) / durs.length }));
