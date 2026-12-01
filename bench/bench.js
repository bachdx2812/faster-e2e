import { spawn, execSync } from 'node:child_process';
const BASE = 'http://127.0.0.1:4599'; const WS = 'ws://127.0.0.1:4598/e2e';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const start = (file, env = {}) => { const p = spawn('node', [file], { env: { ...process.env, ...env }, cwd: import.meta.dirname }); return p; };
const waitLine = p => new Promise(r => p.stdout.once('data', d => r(String(d).trim())));
function sample(agentPids) { // RSS (MB) and CPU seconds of browser processes and the agents' node processes
  const out = execSync('ps -axo pid=,rss=,time=,command=', { maxBuffer: 1 << 26 }).toString().split('\n');
  let rss = 0; const cpu = {}; let n = 0;
  for (const l of out) { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/); if (!m) continue;
    const isBrowser = m[4].includes('ms-playwright') || m[4].includes('lightpanda serve'); if (!isBrowser && !agentPids.has(+m[1])) continue;
    if (isBrowser) n++; rss += +m[2] / 1024; const [mm, ss] = m[3].split(':'); cpu[m[1]] = +mm * 60 + parseFloat(ss); }
  return { rss, cpu, n };
}
async function run(mode, agents, tests) {
  let bs; if (mode === 'shared') { bs = start('browser-server.js'); await waitLine(bs); }
  if (mode === 'lp') { bs = spawn(process.env.HOME + '/.cache/lightpanda-node/lightpanda', ['serve', '--host', '127.0.0.1', '--port', '9333', '--cdp-max-connections', '64'], { stdio: 'ignore' }); await sleep(700); }
  const base0 = sample(new Set()); // CPU the browser server had used before the measurement
  const t0 = performance.now(); const procs = []; const results = [];
  for (let i = 0; i < agents; i++) { const p = start(mode === 'dom' ? 'agent-dom.js' : 'agent.js', { MODE: mode, WS, BASE, TESTS: String(tests) }); procs.push(p);
    let o = ''; p.stdout.on('data', d => o += d); p.stderr.on('data', d => o += d);
    results.push(new Promise(r => p.on('exit', code => { try { r({ code, ...JSON.parse(o.trim().split('\n').pop()) }); } catch { r({ code, err: o.slice(-300) }); } }))); }
  const pids = new Set(procs.map(p => p.pid)); let peak = 0, peakProcs = 0; const cpu = {}; let done = false;
  const all = Promise.all(results).then(r => { done = true; return r; });
  while (!done) { const s = sample(pids); peak = Math.max(peak, s.rss); peakProcs = Math.max(peakProcs, s.n); Object.assign(cpu, s.cpu); await sleep(150); }
  const res = await all; const wall = performance.now() - t0;
  const fin = sample(pids); Object.assign(cpu, fin.cpu);
  let cpuTotal = 0; for (const [pid, v] of Object.entries(cpu)) cpuTotal += v - (base0.cpu[pid] || 0);
  if (bs) { bs.kill(); await sleep(500); }
  const ok = res.filter(r => r.code === 0);
  return { mode, agents, tests: agents * tests, failed: res.length - ok.length, wall_s: +(wall / 1000).toFixed(2), cpu_s: +cpuTotal.toFixed(1), peak_rss_mb: Math.round(peak), browser_procs: peakProcs,
    avg_startup_ms: Math.round(ok.reduce((a, r) => a + r.startup, 0) / ok.length), avg_test_ms: Math.round(ok.reduce((a, r) => a + r.avgTest, 0) / ok.length), max_test_ms: Math.round(Math.max(...ok.map(r => r.maxTest))), err: res.find(r => r.err)?.err };
}
const app = start('server.js'); await waitLine(app);
const rows = [];
if (!process.env.MODES) await run('shell', 1, 2); // warm the disk cache
const MODES = (process.env.MODES || 'chrome,shell,shared,dom').split(','); const OUT = process.env.OUT || 'results.json';
for (const agents of [1, 4, 8, 16]) for (const mode of MODES) { const r = await run(mode, agents, 6); rows.push(r); console.error(JSON.stringify(r)); await sleep(1500); }
app.kill(); console.table(rows.map(({ err, ...r }) => r));
import('node:fs').then(fs => fs.writeFileSync(import.meta.dirname + '/' + OUT, JSON.stringify(rows, null, 1)));
