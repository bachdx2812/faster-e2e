import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Isolated broker: own socket, 2 slots, short idle timeout. Must be set before the client is imported.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fe2e-'));
Object.assign(process.env, { FASTER_E2E_HOME: home, FASTER_E2E_SLOTS: '2', FASTER_E2E_IDLE_MS: '600' });
delete process.env.FASTER_E2E_SOCKET;
const c = await import('../src/client.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = () => c.status().then(() => true, () => false);

before(() => c.ensureBroker());
after(async () => { await c.stop().catch(() => {}); await sleep(100); fs.rmSync(home, { recursive: true, force: true }); });

test('never grants more than SLOTS, and grants in FIFO order', async () => {
  const order = [];
  const reqs = [0, 1, 2, 3, 4].map(async i => { await sleep(i * 40); const r = await c.acquireSlot('t' + i); order.push(i); return r; });
  const [r0, r1] = await Promise.all(reqs.slice(0, 2));
  await sleep(300);
  let s = await c.status();
  assert.deepEqual([s.active, s.queued], [2, 3]);
  assert.deepEqual(s.waiting, ['t2', 't3', 't4']);
  r0(); const r2 = await reqs[2];
  r1(); const r3 = await reqs[3];
  r2(); const r4 = await reqs[4];
  assert.deepEqual(order, [0, 1, 2, 3, 4]);
  r3(); r4(); await sleep(50);
  s = await c.status();
  assert.deepEqual([s.active, s.queued], [0, 0]);
});

test('a killed client gives its slot back', async () => {
  const code = `import(${JSON.stringify(fileURLToPath(new URL('../src/client.js', import.meta.url)))}).then(async c => { await c.acquireSlot('victim'); console.log('got'); setInterval(() => {}, 1000); })`;
  const kids = [0, 1].map(() => spawn(process.execPath, ['-e', code], { env: process.env, stdio: ['ignore', 'pipe', 'inherit'] }));
  await Promise.all(kids.map(k => new Promise(r => k.stdout.once('data', r))));
  assert.equal((await c.status()).active, 2);
  let got = false; const p = c.acquireSlot('next').then(r => { got = true; return r; });
  await sleep(150); assert.equal(got, false);
  kids[0].kill('SIGKILL');
  (await p)(); kids[1].kill('SIGKILL'); await sleep(100);
  assert.equal((await c.status()).active, 0);
});

test('a waiter survives the broker being killed', async () => {
  const [a, b] = [await c.acquireSlot('a'), await c.acquireSlot('b')];
  const waiting = c.acquireSlot('waiter');
  await sleep(100);
  process.kill((await c.status()).pid, 'SIGKILL');
  const r = await waiting; // restarted the broker and queued again
  a(); b(); r();
  assert.equal(await alive(), true);
});

test('broker exits when idle, but not while a slot is held', async () => {
  const r = await c.acquireSlot('long');
  await sleep(1200);
  assert.equal(await alive(), true);
  r(); await sleep(1200);
  assert.equal(await alive(), false);
});

test('a stale socket file does not block a new broker', async () => {
  await c.ensureBroker();
  process.kill((await c.status()).pid, 'SIGKILL'); await sleep(100);
  assert.equal(fs.existsSync(path.join(home, 'broker.sock')), true);
  assert.equal((await c.ensureBroker()).slots, 2);
});
