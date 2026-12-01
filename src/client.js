import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { socketPath } from './paths.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = (path, timeout = 2000) => new Promise((resolve, reject) => {
  const req = http.get({ socketPath: socketPath(), path, timeout }, res => {
    let b = ''; res.on('data', d => b += d);
    res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    res.on('error', reject);
  });
  req.on('timeout', () => req.destroy(new Error('faster-e2e: broker did not answer ' + path)));
  req.on('error', reject);
});

/** Makes sure the broker is running; starts it detached if it is not. Resolves to its status. */
export async function ensureBroker() {
  try { return await get('/status'); } catch {}
  spawn(process.execPath, [fileURLToPath(new URL('./broker.js', import.meta.url))], { detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 100; i++) { await sleep(50); try { return await get('/status'); } catch {} }
  throw new Error('faster-e2e: could not start the broker at ' + socketPath());
}

// Opens a long-lived request; resolves to a release function once `word` arrives, or null if the broker went away.
const lease = (path, word) => new Promise(resolve => {
  let granted = false;
  const req = http.get({ socketPath: socketPath(), path, agent: false }, res => {
    res.on('data', d => { if (!granted && String(d).includes(word)) { granted = true; resolve(() => req.destroy()); } });
    res.on('close', () => { if (!granted) resolve(null); });
    res.on('error', () => {});
  });
  req.on('error', () => { if (!granted) resolve(null); });
});

async function leaseWithRetry(path, word) {
  for (let attempt = 0; attempt < 5; attempt++) { // the broker may exit (idle, killed) between calls: restart and retry
    await ensureBroker();
    const release = await lease(path, word);
    if (release) return release;
    await sleep(200);
  }
  throw new Error('faster-e2e: lost the broker while waiting');
}

/** Waits in the machine-wide queue for a slot. Resolves to release(). The slot also frees itself if this process dies. */
export const acquireSlot = (who = '') => leaseWithRetry('/slot?who=' + encodeURIComponent(who), 'go');

/**
 * Finds (or starts) the shared browser for this Playwright version and launch options, and holds it.
 * Resolves to { wsEndpoint, release }. The browser stays up until every holder has released it.
 */
export async function sharedBrowser({ engine = 'chromium', version = '', pwCorePath = '', launchOptions = {} } = {}) {
  await ensureBroker();
  const q = new URLSearchParams({ engine, version, pw: pwCorePath, opts: JSON.stringify(launchOptions) });
  const r = await get('/browser?' + q, 60_000);
  if (r.error) throw new Error('faster-e2e: ' + r.error);
  const release = await lease('/hold?key=' + encodeURIComponent(r.key), 'held');
  if (!release) throw new Error('faster-e2e: lost the broker while connecting to the shared browser');
  return { wsEndpoint: r.wsEndpoint, release };
}

export const status = () => get('/status');
export const stop = () => get('/stop');
