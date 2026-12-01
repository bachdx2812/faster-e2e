// Thăm dò giới hạn của Lightpanda với các thao tác e2e thường gặp
import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('ws://127.0.0.1:9333');
const ctx = await browser.newContext(); const page = await ctx.newPage();
const html = `<style>.gone{display:none}.inv{visibility:hidden}#cover{position:fixed;inset:0;z-index:9}</style>
<button id=a>A</button><div id=h hidden>h</div><div id=c class=gone>c</div><div id=v class=inv>v</div>
<div style="height:3000px"></div><button id=far>far</button><div id=cover></div>
<script>localStorage.setItem('k','1');document.cookie='x=1'</script>`;
const t = async (name, fn) => { try { console.log(name.padEnd(42), JSON.stringify(await Promise.race([fn(), new Promise((_, r) => setTimeout(() => r(new Error('TIMEOUT 4s')), 4000))]))); } catch (e) { console.log(name.padEnd(42), 'LỖI:', String(e.message).split('\n')[0].slice(0, 90)); } };
await page.route('**/app', r => r.fulfill({ contentType: 'text/html', body: html })).catch(e => console.log('route LỖI', e.message));
await t('goto qua page.route (mock mạng)', async () => { await page.goto('http://127.0.0.1:4599/app'); return page.locator('#a').count(); });
await t('isVisible [hidden] (đúng: false)', () => page.locator('#h').isVisible());
await t('isVisible display:none (đúng: false)', () => page.locator('#c').isVisible());
await t('isVisible visibility:hidden (đúng: false)', () => page.locator('#v').isVisible());
await t('boundingBox #far (đúng: y≈3000)', () => page.locator('#far').boundingBox());
await t('click nút bị che (đúng: timeout)', () => page.locator('#a').click({ timeout: 1500 }).then(() => 'CLICK ĐƯỢC'));
await t('localStorage', () => page.evaluate(() => localStorage.getItem('k')));
await t('storageState', async () => { const s = await ctx.storageState(); return { cookies: s.cookies.length, origins: s.origins.length }; });
await t('screenshot', async () => (await page.screenshot()).length + ' bytes');
await t('getByRole', () => page.getByRole('button', { name: 'far' }).count());
await t('context thứ 2 cùng kết nối', async () => { const c2 = await browser.newContext(); const p2 = await c2.newPage(); await p2.goto('http://127.0.0.1:4599/'); const n = await p2.locator('#login').count(); await c2.close(); return n; });
await t('trang thứ 2 cùng context', async () => { const p = await ctx.newPage(); await p.goto('http://127.0.0.1:4599/'); return p.title(); });
process.exit(0);
