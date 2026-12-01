// Probes Lightpanda's limits with common e2e operations
import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('ws://127.0.0.1:9333');
const ctx = await browser.newContext(); const page = await ctx.newPage();
const html = `<style>.gone{display:none}.inv{visibility:hidden}#cover{position:fixed;inset:0;z-index:9}</style>
<button id=a>A</button><div id=h hidden>h</div><div id=c class=gone>c</div><div id=v class=inv>v</div>
<div style="height:3000px"></div><button id=far>far</button><div id=cover></div>
<script>localStorage.setItem('k','1');document.cookie='x=1'</script>`;
const t = async (name, fn) => { try { console.log(name.padEnd(42), JSON.stringify(await Promise.race([fn(), new Promise((_, r) => setTimeout(() => r(new Error('TIMEOUT 4s')), 4000))]))); } catch (e) { console.log(name.padEnd(42), 'ERROR:', String(e.message).split('\n')[0].slice(0, 90)); } };
await page.route('**/app', r => r.fulfill({ contentType: 'text/html', body: html })).catch(e => console.log('route ERROR', e.message));
await t('goto through page.route (mocked network)', async () => { await page.goto('http://127.0.0.1:4599/app'); return page.locator('#a').count(); });
await t('isVisible [hidden] (expected: false)', () => page.locator('#h').isVisible());
await t('isVisible display:none (expected: false)', () => page.locator('#c').isVisible());
await t('isVisible visibility:hidden (expected: false)', () => page.locator('#v').isVisible());
await t('boundingBox #far (expected: y~3000)', () => page.locator('#far').boundingBox());
await t('click a covered button (expected: timeout)', () => page.locator('#a').click({ timeout: 1500 }).then(() => 'CLICKED'));
await t('localStorage', () => page.evaluate(() => localStorage.getItem('k')));
await t('storageState', async () => { const s = await ctx.storageState(); return { cookies: s.cookies.length, origins: s.origins.length }; });
await t('screenshot', async () => (await page.screenshot()).length + ' bytes');
await t('getByRole', () => page.getByRole('button', { name: 'far' }).count());
await t('2nd context on the same connection', async () => { const c2 = await browser.newContext(); const p2 = await c2.newPage(); await p2.goto('http://127.0.0.1:4599/'); const n = await p2.locator('#login').count(); await c2.close(); return n; });
await t('2nd page in the same context', async () => { const p = await ctx.newPage(); await p.goto('http://127.0.0.1:4599/'); return p.title(); });
process.exit(0);
