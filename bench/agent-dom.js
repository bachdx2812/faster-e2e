// Agent không dùng trình duyệt: chạy SPA thật trong happy-dom (DOM + JS trong tiến trình Node), gọi API thật qua HTTP
import { Browser } from 'happy-dom';
const { BASE, TESTS = '5' } = process.env;
const t0 = performance.now();
const until = async (fn, ms = 5000) => { const s = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - s > ms) throw new Error('timeout ' + fn); await new Promise(r => setTimeout(r, 2)); } };
const durs = [];
for (let i = 0; i < +TESTS; i++) {
  const s = performance.now();
  const browser = new Browser({ settings: { enableJavaScriptEvaluation: true, suppressCodeGenerationFromStringsWarning: true } });
  const page = browser.newPage(); await page.goto(BASE); await page.waitUntilComplete();
  const d = page.mainFrame.document, w = page.mainFrame.window;
  d.querySelector('#user').value = 'agent'; d.querySelector('#pass').value = 'secret';
  d.querySelector('#loginForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
  await until(() => d.querySelectorAll('#list li').length === 300);
  for (let k = 0; k < 3; k++) { d.querySelector('#new').value = 'todo ' + k; d.querySelector('#new').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter' })); await until(() => d.querySelectorAll('#list li').length === 301 + k); }
  d.querySelector('#list li input').click();
  await until(() => d.querySelector('#counter').textContent === '1/303');
  await browser.close(); durs.push(performance.now() - s);
}
console.log(JSON.stringify({ startup: 0, total: performance.now() - t0, maxTest: Math.max(...durs), avgTest: durs.reduce((a, b) => a + b) / durs.length }));
