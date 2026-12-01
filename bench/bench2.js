// N agents, each running a real `playwright test` (6 tests), with and without faster-e2e.
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
const dir = import.meta.dirname, root = dir + '/..';
const BASE = 'http://127.0.0.1:4599', DUR = dir + '/durations.txt';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let preexisting = null;
const browserPids = () => new Set(execSync('ps -axo pid=,command=').toString().split('\n').filter(l => /ms-playwright|lightpanda serve/.test(l)).map(l => parseInt(l)));
function sample(pids) { // follows our own process tree, so other sessions' browsers are not counted
  const out = execSync('ps -axo pid=,ppid=,rss=,time=,command=', { maxBuffer: 1 << 26 }).toString().split('\n');
  let rss = 0, n = 0, foreign = 0; const cpu = {};
  for (const l of out) { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/); if (!m) continue;
    const br = m[5].includes('ms-playwright') || m[5].includes('lightpanda serve');
    // ours: in our process tree, or a browser process that did not exist before this run (Chrome helpers detach from the tree)
    const ours = pids.has(+m[1]) || pids.has(+m[2]) || /faster-e2e\/src\/(broker|browser-host)/.test(m[5]) || (br && preexisting && !preexisting.has(+m[1]));
    if (!ours) { if (br) foreign++; continue; }
    pids.add(+m[1]); if (br) n++; rss += +m[3] / 1024; const t = m[4].split(':').map(parseFloat); cpu[m[1]] = t.length === 3 ? t[0] * 3600 + t[1] * 60 + t[2] : t[0] * 60 + t[1]; }
  return { rss, cpu, n, foreign };
}
async function run(label, agents, env) {
  execSync(`node ${root}/bin/faster-e2e.js stop`); await sleep(800); fs.rmSync(DUR, { force: true });
  preexisting = browserPids();
  const t0 = performance.now(); let done = false, failed = 0, foreign = 0; const pids = new Set();
  const all = Promise.all(Array.from({ length: agents }, (_, i) => new Promise(r => {
    const p = spawn('node', [root + '/node_modules/playwright/cli.js', 'test'], { cwd: dir + '/pw', env: { ...process.env, BASE, DUR_FILE: DUR, OUT_DIR: dir + '/.out/' + i, ...env }, stdio: 'ignore' });
    pids.add(p.pid); p.on('exit', c => { if (c) failed++; r(); }); }))).then(() => done = true);
  let peak = 0, procs = 0; const cpu = {};
  while (!done) { const s = sample(pids); peak = Math.max(peak, s.rss); procs = Math.max(procs, s.n); foreign = Math.max(foreign, s.foreign); Object.assign(cpu, s.cpu); await sleep(150); }
  await all; const wall = (performance.now() - t0) / 1000;
  const d = fs.readFileSync(DUR, 'utf8').trim().split('\n').map(Number).sort((a, b) => a - b);
  let st = {}; try { st = JSON.parse(execSync(`node -e "import('${root}/src/client.js').then(c=>c.status()).then(s=>console.log(JSON.stringify(s))).catch(()=>console.log('{}'))"`).toString()); } catch {}
  return { label, agents, tests_ok: d.length, failed_agents: failed, wall_s: +wall.toFixed(1), cpu_s: +Object.values(cpu).reduce((a, b) => a + b, 0).toFixed(1), peak_rss_mb: Math.round(peak), browser_procs: procs,
    test_p50_ms: d[d.length >> 1], test_max_ms: d.at(-1), max_queue_wait_s: st.maxWaitMs ? +(st.maxWaitMs / 1000).toFixed(1) : 0, other_sessions_browsers: foreign };
}
const app = spawn('node', [dir + '/server.js']); await new Promise(r => app.stdout.once('data', r));
const N = +(process.env.AGENTS || 16), rows = [];
const cases = [
  ['1 agent (baseline)', 1, { FAST: 'off' }],
  ['full Chrome, no queue', N, { FAST: 'off', CHANNEL: 'chromium' }],
  ['headless shell, no queue', N, { FAST: 'off' }],
  ['queue (5 slots)', N, { FAST: 'queue', FASTER_E2E_SLOTS: '5' }],
  ['queue (5 slots) + shared browser', N, { FAST: 'shared', FASTER_E2E_SLOTS: '5' }],
  ['queue (8 slots)', N, { FAST: 'queue', FASTER_E2E_SLOTS: '8' }],
  ['queue (8 slots) + shared browser', N, { FAST: 'shared', FASTER_E2E_SLOTS: '8' }],
];
if (process.env.LP) cases.splice(0, cases.length,
  ['1 agent, headless shell', 1, { FAST: 'off' }],
  ['1 agent, Lightpanda', 1, { FAST: 'shared', FASTER_E2E_ENGINE: 'lightpanda' }],
  ['headless shell, no queue', N, { FAST: 'off' }],
  ['queue (5 slots) + shared browser', N, { FAST: 'shared', FASTER_E2E_SLOTS: '5' }],
  ['Lightpanda, no queue', N, { FAST: 'shared', FASTER_E2E_ENGINE: 'lightpanda', FASTER_E2E_QUEUE: '0' }],
  ['Lightpanda + queue (5 slots)', N, { FAST: 'shared', FASTER_E2E_ENGINE: 'lightpanda', FASTER_E2E_SLOTS: '5' }],
  ['Lightpanda + queue (10 slots)', N, { FAST: 'shared', FASTER_E2E_ENGINE: 'lightpanda', FASTER_E2E_SLOTS: '10' }]);
await run('warmup', 1, { FAST: 'off' });
for (const [l, n, e] of cases) { const r = await run(l, n, e); rows.push(r); console.error(JSON.stringify(r)); await sleep(1500); }
execSync(`node ${root}/bin/faster-e2e.js stop`); app.kill();
fs.writeFileSync(dir + (process.env.LP ? '/results3.json' : '/results2.json'), JSON.stringify(rows, null, 1)); console.table(rows);
