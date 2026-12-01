#!/usr/bin/env node
// faster-e2e broker: one process per machine (per user).
//  - FIFO queue: at most SLOTS browser tests run at once across every agent and project.
//  - Shared browsers: one Chromium headless shell per Playwright version, and/or one Lightpanda.
// Slots and holds are tied to an open HTTP response: when a client dies, its slot frees itself.
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HOME, SOCKET } from './paths.js';

const num = (v, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 1 ? n : d; };
const SLOTS = num(process.env.FASTER_E2E_SLOTS, Math.max(2, Math.floor(os.availableParallelism() / 2)));
const IDLE_MS = num(process.env.FASTER_E2E_IDLE_MS, 10 * 60_000);
const LP_PORT = num(process.env.FASTER_E2E_LP_PORT, 4578);

let active = 0, holds = 0, served = 0, maxWaitMs = 0;
const queue = [];            // { res, since, who, granted }
const browsers = new Map();  // Playwright version | 'lightpanda' -> { proc, ws: Promise<string> }
let idleTimer;

function pump() {
  while (active < SLOTS && queue.length) {
    const w = queue.shift();
    if (w.res.destroyed) continue;
    active++; served++; w.granted = true;
    maxWaitMs = Math.max(maxWaitMs, Date.now() - w.since);
    w.res.write('go\n');
  }
  // Only idle when nobody runs, waits, or holds a shared browser open.
  clearTimeout(idleTimer);
  if (!active && !queue.length && !holds) idleTimer = setTimeout(shutdown, IDLE_MS);
}

function chromiumFor(version, pwCore) {
  const b = browsers.get(version);
  if (b) return b.ws;
  if (!version || !pwCore || !path.isAbsolute(pwCore)) return Promise.reject(new Error('bad playwright-core path'));
  // stdin stays piped: the host exits when this process dies, so no browser is orphaned.
  const proc = spawn(process.execPath, [fileURLToPath(new URL('./browser-host.js', import.meta.url)), pwCore], { stdio: ['pipe', 'pipe', 'pipe'] });
  const ws = new Promise((resolve, reject) => {
    let out = '', err = '';
    proc.stdout.on('data', d => { out += d; const m = out.match(/ws:\/\/\S+/); if (m) resolve(m[0]); });
    proc.stderr.on('data', d => { err = (err + d).slice(-2000); });
    proc.on('error', reject);
    proc.on('exit', code => { browsers.delete(version); reject(new Error(`browser host exited (${code}): ${err.trim().split('\n').slice(0, 3).join(' | ')}`)); });
  });
  ws.catch(() => {});
  browsers.set(version, { proc, ws });
  return ws;
}

// Lightpanda: a headless browser without rendering, driven over CDP. One process serves every agent.
function lightpanda() {
  const b = browsers.get('lightpanda');
  if (b) return b.ws;
  const bin = process.env.FASTER_E2E_LIGHTPANDA || path.join(os.homedir(), '.cache/lightpanda-node/lightpanda');
  if (!fs.existsSync(bin)) return Promise.reject(new Error(`Lightpanda binary not found at ${bin} (install @lightpanda/browser or set FASTER_E2E_LIGHTPANDA)`));
  const proc = spawn(bin, ['serve', '--host', '127.0.0.1', '--port', String(LP_PORT), '--cdp-max-connections', '128'], { stdio: 'ignore' });
  const ws = new Promise((resolve, reject) => {
    let done = false;
    const fail = e => { done = true; browsers.delete('lightpanda'); reject(e); };
    proc.on('error', fail);
    proc.on('exit', code => fail(new Error(`lightpanda exited (${code}); is port ${LP_PORT} in use?`)));
    const t0 = Date.now();
    const probe = () => { if (done) return; http.get({ host: '127.0.0.1', port: LP_PORT, path: '/json/version' }, r => { r.resume(); done = true; resolve('ws://127.0.0.1:' + LP_PORT); })
      .on('error', () => Date.now() - t0 > 10_000 ? (proc.kill(), fail(new Error('lightpanda did not start'))) : setTimeout(probe, 30)); };
    setTimeout(probe, 30);
  });
  ws.catch(() => {});
  browsers.set('lightpanda', { proc, ws });
  return ws;
}

function shutdown() {
  for (const b of browsers.values()) b.proc.kill();
  if (process.platform !== 'win32') try { fs.unlinkSync(SOCKET); } catch {}
  process.exit(0);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/slot') {
    res.writeHead(200, { 'content-type': 'text/plain' }); res.write('wait\n');
    const w = { res, since: Date.now(), who: url.searchParams.get('who') || '', granted: false };
    res.on('close', () => { if (w.granted) active--; else { const i = queue.indexOf(w); if (i >= 0) queue.splice(i, 1); } pump(); });
    queue.push(w); return pump();
  }
  if (url.pathname === '/hold') { // keeps the broker (and its browsers) alive while a worker is connected
    res.writeHead(200, { 'content-type': 'text/plain' }); res.write('held\n');
    holds++; res.on('close', () => { holds--; pump(); });
    return pump();
  }
  if (url.pathname === '/browser') {
    try { res.end(JSON.stringify({ wsEndpoint: url.searchParams.get('engine') === 'lightpanda' ? await lightpanda() : await chromiumFor(url.searchParams.get('version'), url.searchParams.get('pw')) })); }
    catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: String(e.message) })); }
    return;
  }
  if (url.pathname === '/status') return res.end(JSON.stringify({ pid: process.pid, slots: SLOTS, active, queued: queue.length, holds, served, maxWaitMs, waiting: queue.map(w => w.who), browsers: [...browsers.keys()] }));
  if (url.pathname === '/stop') { res.end('{}'); return setTimeout(shutdown, 50); }
  res.writeHead(404); res.end();
});

function listen(retry = true) {
  server.once('error', e => {
    if (e.code !== 'EADDRINUSE' || !retry) { console.error(e.message); process.exit(1); }
    // Socket file exists: either another broker is alive (then we are not needed) or it is stale.
    const c = net.connect(SOCKET);
    c.on('connect', () => process.exit(0));
    c.on('error', () => { try { fs.unlinkSync(SOCKET); } catch {} listen(false); });
  });
  server.listen(SOCKET, pump);
}
if (process.platform !== 'win32') fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
listen();
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
