import { chromium } from 'playwright';
import { runFlow } from './flow.js';
const browser = await chromium.connectOverCDP(process.env.CDP);
for (let i = 0; i < 3; i++) { const s = performance.now(); const ctx = await browser.newContext(); const page = await ctx.newPage();
  await runFlow(page, process.env.BASE); await ctx.close(); console.log('ok', Math.round(performance.now() - s), 'ms'); }
await browser.close();
