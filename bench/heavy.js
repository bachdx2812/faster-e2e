// Benchmark for render-heavy pages (canvas games, dashboards): N agents drive the page at once.
// The key number is frames per second seen by the page: when it collapses, timing-based tests go wrong.
//   node bench/heavy.js                                   built-in canvas stress page
//   node bench/heavy.js --dir <built app dir> --ready '#app[data-boot-phase="ready"]'
//   options: --agents 1,4,8  --slots 2  --out file.json
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execSync } from 'node:child_process';
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const dir = import.meta.dirname, root = path.join(dir, '..');
const appDir = arg('dir'), READY = arg('ready', appDir ? '' : 'canvas[data-ready]');
const AGENTS = arg('agents', '1,4,8').split(',').map(Number), SLOTS = arg('slots', '2');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };
const STRESS = `<!doctype html><meta charset=utf-8><title>stress</title><style>html,body{margin:0;height:100%;background:#0e1320}canvas{width:100vw;height:100vh;display:block}</style><canvas></canvas><script>
const c=document.querySelector('canvas'),x=c.getContext('2d');c.width=innerWidth;c.height=innerHeight;
const P=Array.from({length:1500},(_,i)=>({x:Math.random()*c.width,y:Math.random()*c.height,vx:Math.random()*4-2,vy:Math.random()*4-2,r:6+i%18,h:i%360}));
function f(){x.fillStyle='rgba(14,19,32,.35)';x.fillRect(0,0,c.width,c.height);for(const p of P){p.x+=p.vx;p.y+=p.vy;if(p.x<0||p.x>c.width)p.vx*=-1;if(p.y<0||p.y>c.height)p.vy*=-1;
const g=x.createRadialGradient(p.x,p.y,1,p.x,p.y,p.r);g.addColorStop(0,'hsla('+p.h+',90%,70%,.9)');g.addColorStop(1,'hsla('+p.h+',90%,50%,0)');x.fillStyle=g;x.beginPath();x.arc(p.x,p.y,p.r,0,7);x.fill();}
c.dataset.ready=1;requestAnimationFrame(f)}requestAnimationFrame(f);addEventListener('click',e=>P.push({x:e.clientX,y:e.clientY,vx:3,vy:-3,r:30,h:0}));</script>`;
const server = http.createServer((req, res) => {
  if (!appDir) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(STRESS); }
  let p = path.join(appDir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(path.resolve(appDir))) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) p = path.join(appDir, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const BASE = 'http://127.0.0.1:' + server.address().port + '/';
let preexisting = null;
const browserPids = () => new Set(execSync('ps -axo pid=,command=').toString().split('\n').filter(l => /ms-playwright/.test(l)).map(l => parseInt(l)));
function sample(pids) {
  let rss = 0, n = 0, foreign = 0; const cpu = {};
  for (const l of execSync('ps -axo pid=,ppid=,rss=,time=,command=', { maxBuffer: 1 << 26 }).toString().split('\n')) {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/); if (!m) continue;
    const ours = pids.has(+m[1]) || pids.has(+m[2]) || /faster-e2e\/src\/(broker|browser-host)/.test(m[5]) || (m[5].includes('ms-playwright') && preexisting && !preexisting.has(+m[1]));
    if (!ours && m[5].includes('ms-playwright')) foreign++;
    if (ours) pids.add(+m[1]); else continue; // follow the process tree, so other sessions' browsers are not counted
    if (m[5].includes('ms-playwright')) n++;
    rss += +m[3] / 1024; const t = m[4].split(':').map(parseFloat); cpu[m[1]] = t.length === 3 ? t[0] * 3600 + t[1] * 60 + t[2] : t[0] * 60 + t[1];
  }
  return { rss, cpu, n, foreign };
}
const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
async function run(label, agents, env) {
  execSync(`node ${root}/bin/faster-e2e.js stop`); await sleep(700);
  preexisting = browserPids();
  const t0 = performance.now(); let done = false; const pids = new Set(), out = [];
  const all = Promise.all(Array.from({ length: agents }, () => new Promise(r => {
    const p = spawn('node', [dir + '/heavy-agent.js'], { env: { ...process.env, BASE, READY, FASTER_E2E_SLOTS: SLOTS, FASTER_E2E_BROWSER_GRACE_MS: '2000', ...env } });
    pids.add(p.pid); let o = ''; p.stdout.on('data', d => o += d); p.stderr.on('data', d => o += d);
    p.on('exit', code => { try { out.push(JSON.parse(o.trim().split('\n').pop())); } catch { out.push({ err: o.slice(-300) }); } r(); }); }))).then(() => done = true);
  let peak = 0, procs = 0, foreign = 0; const cpu = {}, base = {};
  while (!done) { const s = sample(pids); peak = Math.max(peak, s.rss); procs = Math.max(procs, s.n); foreign = Math.max(foreign, s.foreign); for (const [k, v] of Object.entries(s.cpu)) { base[k] ??= 0; cpu[k] = v; } await sleep(200); }
  await all; const wall = (performance.now() - t0) / 1000;
  const ok = out.filter(o => !o.err), fps = ok.flatMap(o => o.fps), boot = ok.flatMap(o => o.boot);
  return { label, agents, failed: out.length - ok.length, wall_s: +wall.toFixed(1), cpu_s: +Object.values(cpu).reduce((a, b) => a + b, 0).toFixed(1), peak_rss_mb: Math.round(peak), browser_procs: procs,
    fps_median: fps.length ? +med(fps).toFixed(1) : null, fps_min: fps.length ? +Math.min(...fps).toFixed(1) : null, boot_median_ms: boot.length ? Math.round(med(boot)) : null, boot_max_ms: boot.length ? Math.round(Math.max(...boot)) : null, other_sessions_browsers: foreign, err: out.find(o => o.err)?.err };
}
const GPU = '--use-angle=default --enable-webgl --enable-gpu-rasterization';
const rows = [];
if (process.argv.includes('--sweep')) { // which slot count and which flags suit a render-heavy page?
  const n = Math.max(...AGENTS);
  for (const [label, env] of [
    ['1 agent, no flags', { MODE: 'private' }, 1],
    ['1 agent, --use-angle=default --enable-webgl', { MODE: 'private', ARGS: '--use-angle=default --enable-webgl' }, 1],
    ['1 agent, --enable-gpu-rasterization', { MODE: 'private', ARGS: '--enable-gpu-rasterization' }, 1],
    ['1 agent, all GPU flags', { MODE: 'private', ARGS: GPU }, 1],
    ...[2, 3, 4, 6].flatMap(k => [
      [`private + GPU + queue (${k} slots)`, { MODE: 'private', QUEUE: '1', ARGS: GPU, FASTER_E2E_SLOTS: String(k) }, n],
      [`shared + GPU + queue (${k} slots)`, { MODE: 'shared', QUEUE: '1', ARGS: GPU, FASTER_E2E_SLOTS: String(k) }, n],
    ]),
    ['private, no flags + queue (4 slots)', { MODE: 'private', QUEUE: '1', FASTER_E2E_SLOTS: '4' }, n],
  ]) { const r = await run(label, env.MODE && label.startsWith('1 agent') ? 1 : n, env); rows.push(r); console.error(JSON.stringify(r)); await sleep(1500); }
} else
for (const n of AGENTS) for (const [label, env] of [
  ['private browser each', { MODE: 'private' }],
  ['shared browser', { MODE: 'shared' }],
  [`shared + queue (${SLOTS} slots)`, { MODE: 'shared', QUEUE: '1' }],
  ['private + GPU flags', { MODE: 'private', ARGS: GPU }],
  [`shared + GPU flags + queue (${SLOTS} slots)`, { MODE: 'shared', QUEUE: '1', ARGS: GPU }],
]) { if (n === 1 && env.QUEUE) continue; const r = await run(label, n, env); rows.push(r); console.error(JSON.stringify(r)); await sleep(1500); }
execSync(`node ${root}/bin/faster-e2e.js stop`); server.close();
fs.writeFileSync(arg('out', dir + '/results-heavy.json'), JSON.stringify(rows.map(({ err, ...r }) => r), null, 1));
console.table(rows.map(({ err, ...r }) => r));
