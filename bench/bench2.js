// Đo N agent, mỗi agent chạy `playwright test` thật (6 test), có và không có faster-e2e.
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
const dir = import.meta.dirname, root = dir + '/..';
const BASE = 'http://127.0.0.1:4599', DUR = dir + '/durations.txt';
const sleep = ms => new Promise(r => setTimeout(r, ms));
function sample() {
  const out = execSync('ps -axo pid=,rss=,time=,command=', { maxBuffer: 1 << 26 }).toString().split('\n');
  let rss = 0, n = 0; const cpu = {};
  for (const l of out) { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/); if (!m) continue;
    const br = m[4].includes('ms-playwright') || m[4].includes('lightpanda serve'); if (!br && !m[4].includes('faster-e2e')) continue;
    if (/bench2\.js|server\.js/.test(m[4])) continue;
    if (br) n++; rss += +m[2] / 1024; const [mm, ss] = m[3].split(':'); cpu[m[1]] = +mm * 60 + parseFloat(ss); }
  return { rss, cpu, n };
}
async function run(label, agents, env) {
  execSync(`node ${root}/bin/faster-e2e.js stop`); await sleep(800); fs.rmSync(DUR, { force: true });
  const t0 = performance.now(); let done = false, failed = 0;
  const all = Promise.all(Array.from({ length: agents }, (_, i) => new Promise(r => {
    const p = spawn('node', [root + '/node_modules/playwright/cli.js', 'test'], { cwd: dir + '/pw', env: { ...process.env, BASE, DUR_FILE: DUR, OUT_DIR: dir + '/.out/' + i, ...env }, stdio: 'ignore' });
    p.on('exit', c => { if (c) failed++; r(); }); }))).then(() => done = true);
  let peak = 0, procs = 0; const cpu = {};
  while (!done) { const s = sample(); peak = Math.max(peak, s.rss); procs = Math.max(procs, s.n); Object.assign(cpu, s.cpu); await sleep(150); }
  await all; const wall = (performance.now() - t0) / 1000;
  const d = fs.readFileSync(DUR, 'utf8').trim().split('\n').map(Number).sort((a, b) => a - b);
  let st = {}; try { st = JSON.parse(execSync(`node -e "import('${root}/src/client.js').then(c=>c.status()).then(s=>console.log(JSON.stringify(s))).catch(()=>console.log('{}'))"`).toString()); } catch {}
  return { label, agents, tests_ok: d.length, failed_agents: failed, wall_s: +wall.toFixed(1), cpu_s: +Object.values(cpu).reduce((a, b) => a + b, 0).toFixed(1), peak_rss_mb: Math.round(peak), browser_procs: procs,
    test_p50_ms: d[d.length >> 1], test_max_ms: d.at(-1), max_queue_wait_s: st.maxWaitMs ? +(st.maxWaitMs / 1000).toFixed(1) : 0 };
}
const app = spawn('node', [dir + '/server.js']); await new Promise(r => app.stdout.once('data', r));
const N = +(process.env.AGENTS || 16), rows = [];
const cases = [
  ['1 agent (chuẩn so sánh)', 1, { FAST: 'off' }],
  ['full Chrome, không hàng đợi', N, { FAST: 'off', CHANNEL: 'chromium' }],
  ['headless shell, không hàng đợi', N, { FAST: 'off' }],
  ['hàng đợi 5 slot', N, { FAST: 'queue', FASTER_E2E_SLOTS: '5' }],
  ['hàng đợi 5 slot + browser chung', N, { FAST: 'shared', FASTER_E2E_SLOTS: '5' }],
  ['hàng đợi 8 slot', N, { FAST: 'queue', FASTER_E2E_SLOTS: '8' }],
  ['hàng đợi 8 slot + browser chung', N, { FAST: 'shared', FASTER_E2E_SLOTS: '8' }],
];
if (process.env.LP) cases.splice(0, cases.length,
  ['1 agent, headless shell', 1, { FAST: 'off' }],
  ['1 agent, Lightpanda', 1, { FAST: 'shared', FASTER_E2E_ENGINE: 'lightpanda' }],
  ['headless shell, không hàng đợi', N, { FAST: 'off' }],
  ['hàng đợi 5 slot + browser chung', N, { FAST: 'shared', FASTER_E2E_SLOTS: '5' }],
  ['Lightpanda, không hàng đợi', N, { FAST: 'shared', FASTER_E2E_ENGINE: 'lightpanda', FASTER_E2E_QUEUE: '0' }],
  ['Lightpanda + hàng đợi 5 slot', N, { FAST: 'shared', FASTER_E2E_ENGINE: 'lightpanda', FASTER_E2E_SLOTS: '5' }],
  ['Lightpanda + hàng đợi 10 slot', N, { FAST: 'shared', FASTER_E2E_ENGINE: 'lightpanda', FASTER_E2E_SLOTS: '10' }]);
await run('warmup', 1, { FAST: 'off' });
for (const [l, n, e] of cases) { const r = await run(l, n, e); rows.push(r); console.error(JSON.stringify(r)); await sleep(1500); }
execSync(`node ${root}/bin/faster-e2e.js stop`); app.kill();
fs.writeFileSync(dir + (process.env.LP ? '/results3.json' : '/results2.json'), JSON.stringify(rows, null, 1)); console.table(rows);
