#!/usr/bin/env node
// faster-e2e broker: một tiến trình cho cả máy.
//  - Hàng đợi FIFO: tối đa SLOTS test trình duyệt chạy cùng lúc trên toàn máy (mọi agent, mọi dự án).
//  - Browser server dùng chung: một Chromium headless shell cho mỗi phiên bản Playwright.
// Slot gắn với kết nối HTTP: client chết hay bị kill thì slot tự trả lại.
import http from 'node:http';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

export const PORT = +(process.env.FASTER_E2E_PORT || 4577);
const SLOTS = +(process.env.FASTER_E2E_SLOTS || Math.max(2, Math.floor(os.availableParallelism() / 2)));
const IDLE_MS = +(process.env.FASTER_E2E_IDLE_MS || 10 * 60_000);

let active = 0, served = 0, maxWaitMs = 0;
const queue = [];            // { res, since, who }
const browsers = new Map();  // phiên bản Playwright -> { proc, ws: Promise<string> }
let idleTimer;

function pump() {
  while (active < SLOTS && queue.length) {
    const w = queue.shift();
    if (w.res.destroyed) continue;
    active++; served++; w.granted = true;
    maxWaitMs = Math.max(maxWaitMs, Date.now() - w.since);
    w.res.write('go\n');
  }
  clearTimeout(idleTimer);
  if (!active && !queue.length) idleTimer = setTimeout(shutdown, IDLE_MS);
}

function browserFor(version, pwCore) {
  let b = browsers.get(version);
  if (b) return b.ws;
  const proc = spawn(process.execPath, [fileURLToPath(new URL('./browser-host.js', import.meta.url)), pwCore], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ws = new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', d => { out += d; const m = out.match(/ws:\/\/\S+/); if (m) resolve(m[0]); });
    proc.on('exit', code => { browsers.delete(version); reject(new Error('browser host exited ' + code)); });
  });
  ws.catch(() => {});
  browsers.set(version, { proc, ws });
  return ws;
}

// Lightpanda: trình duyệt headless không vẽ giao diện, nối qua CDP. Một tiến trình phục vụ mọi agent.
function lightpanda() {
  let b = browsers.get('lightpanda');
  if (b) return b.ws;
  const bin = process.env.FASTER_E2E_LIGHTPANDA || path.join(os.homedir(), '.cache/lightpanda-node/lightpanda');
  const port = +(process.env.FASTER_E2E_LP_PORT || PORT + 1);
  if (!fs.existsSync(bin)) return Promise.reject(new Error('Lightpanda binary not found at ' + bin + ' (install @lightpanda/browser or set FASTER_E2E_LIGHTPANDA)'));
  const proc = spawn(bin, ['serve', '--host', '127.0.0.1', '--port', String(port), '--cdp-max-connections', '128'], { stdio: 'ignore' });
  const ws = new Promise((resolve, reject) => {
    proc.on('exit', code => { browsers.delete('lightpanda'); reject(new Error('lightpanda exited ' + code)); });
    const t0 = Date.now();
    const probe = () => http.get({ host: '127.0.0.1', port, path: '/json/version' }, r => { r.resume(); resolve('ws://127.0.0.1:' + port); })
      .on('error', () => Date.now() - t0 > 10_000 ? reject(new Error('lightpanda did not start')) : setTimeout(probe, 30));
    probe();
  });
  ws.catch(() => {});
  browsers.set('lightpanda', { proc, ws });
  return ws;
}

function shutdown() { for (const b of browsers.values()) b.proc.kill(); process.exit(0); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/slot') {
    res.writeHead(200, { 'content-type': 'text/plain' }); res.write('wait\n');
    const w = { res, since: Date.now(), who: url.searchParams.get('who') || '' };
    res.on('close', () => { if (w.granted) { active--; } else { const i = queue.indexOf(w); if (i >= 0) queue.splice(i, 1); } pump(); });
    queue.push(w); return pump();
  }
  if (url.pathname === '/browser') {
    try { res.end(JSON.stringify({ wsEndpoint: url.searchParams.get('engine') === 'lightpanda' ? await lightpanda() : await browserFor(url.searchParams.get('version'), url.searchParams.get('pw')) })); }
    catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: String(e.message) })); }
    return;
  }
  if (url.pathname === '/status') return res.end(JSON.stringify({ pid: process.pid, slots: SLOTS, active, queued: queue.length, served, maxWaitMs, browsers: [...browsers.keys()] }));
  if (url.pathname === '/stop') { res.end('{}'); return setTimeout(shutdown, 50); }
  res.writeHead(404); res.end();
});
server.on('error', e => { if (e.code === 'EADDRINUSE') process.exit(0); throw e; }); // đã có broker khác
server.listen(PORT, '127.0.0.1', pump);
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
