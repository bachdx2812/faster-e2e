import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = +(process.env.FASTER_E2E_PORT || 4577);
const get = path => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: PORT, path }, res => { let b = ''; res.on('data', d => b += d); res.on('end', () => resolve(JSON.parse(b))); }).on('error', reject);
});

/** Bảo đảm broker đang chạy; tự khởi động (tách rời) nếu chưa có. */
export async function ensureBroker() {
  try { return await get('/status'); } catch {}
  spawn(process.execPath, [fileURLToPath(new URL('./broker.js', import.meta.url))], { detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 50)); try { return await get('/status'); } catch {} }
  throw new Error('faster-e2e: could not start the broker on port ' + PORT);
}

/** Xếp hàng lấy một slot. Trả về hàm release(). Slot tự trả nếu tiến trình chết. */
export async function acquireSlot(who = '') {
  await ensureBroker();
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/slot?who=' + encodeURIComponent(who), agent: false }, res => {
      res.on('data', d => { if (String(d).includes('go')) resolve(() => req.destroy()); });
      res.on('error', () => {});
    });
    req.on('error', reject);
  });
}

/** Endpoint của browser server dùng chung cho phiên bản Playwright này. */
export async function sharedBrowserEndpoint(version, pwCorePath, engine = 'chromium') {
  await ensureBroker();
  const r = await get(`/browser?engine=${engine}&version=${encodeURIComponent(version)}&pw=${encodeURIComponent(pwCorePath)}`);
  if (r.error) throw new Error('faster-e2e: ' + r.error);
  return r.wsEndpoint;
}

export const status = () => get('/status');
export const stop = () => get('/stop');
