import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A small repository, a server for it, and records written the way a Playwright worker writes them.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fe2e-impact-')));
const root = path.join(tmp, 'app');
process.env.FASTER_E2E_HOME = path.join(tmp, 'home');
const { plan, describe, snapshot, Recorder } = await import('../src/impact.js');
const bin = fileURLToPath(new URL('../bin/faster-e2e.js', import.meta.url));

const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); };
const git = (...a) => execFileSync('git', a, { cwd: root, stdio: 'pipe' });
const map = sources => JSON.stringify({ version: 3, sources, mappings: '' });
let server, origin;

before(async () => {
  write('public/index.html', '<h1>home</h1>'); write('public/home.js', '1'); write('public/cart.css', 'a{}');
  write('src/cart.js', '1'); write('src/inline.ts', '1'); write('server/api.js', '1'); write('README.md', 'x');
  write('tests/home.spec.js', '1'); write('tests/cart.spec.js', '1'); write('tests/helper.js', '1');
  git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'init');
  server = http.createServer((q, s) => {
    const send = (type, body) => s.setHeader('content-type', type).end(body);
    if (q.url === '/built/cart.js') return send('text/javascript', '1;\n//# sourceMappingURL=cart.js.map');
    if (q.url === '/built/cart.js.map') return send('application/json', map(['webpack://app/./src/cart.js', 'webpack://app/./node_modules/dep/index.js']));
    if (q.url === '/src/inline.ts') return send('text/javascript', '1;\n//# sourceMappingURL=data:application/json;base64,' + Buffer.from(map(['inline.ts'])).toString('base64'));
    if (q.url === '/built/plain.js') return send('text/javascript', '1;');
    const f = path.join(root, 'public', q.url === '/' ? 'index.html' : q.url);
    return fs.existsSync(f) ? send('text/plain', fs.readFileSync(f)) : s.writeHead(404).end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  origin = 'http://127.0.0.1:' + server.address().port;
});
after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

// Records one test as passed (or not), having requested these `type url` pairs.
async function record(id, file, requests, status = 'passed') {
  const p = plan(root), planFile = path.join(tmp, 'plan.json');
  fs.writeFileSync(planFile, JSON.stringify({ ...p, affected: true }));
  const rec = new Recorder(planFile);
  await rec.save({ testId: id, file: path.join(root, file), status, expectedStatus: 'passed', titlePath: ['', id], project: { name: '', use: {}, outputDir: path.join(root, 'test-results') } },
    new Set(requests.map(r => r.replace(' /', ' ' + origin + '/'))));
  return rec;
}
const recordAll = async () => {
  await record('home', 'tests/home.spec.js', ['document /', 'script /home.js', 'fetch /api/x', 'script https://cdn.example.com/lib.js']);
  await record('cart', 'tests/cart.spec.js', ['stylesheet /cart.css', 'script /built/cart.js', 'script /src/inline.ts']);
};
const toRun = () => plan(root, { write: false }).run.map(r => r.id).sort();
const readRec = id => JSON.parse(fs.readFileSync(path.join(plan(root, { write: false }).dir, `rec-${id}.json`), 'utf8'));

test('a record lists the repository files behind what the page requested, through source maps too', async () => {
  await recordAll();
  assert.deepEqual(readRec('home').deps, ['public/home.js', 'public/index.html']);
  assert.deepEqual(readRec('cart').deps, ['public/cart.css', 'src/cart.js', 'src/inline.ts']);
  assert.equal(readRec('cart').opaque, undefined);
  assert.deepEqual(toRun(), []);
});

test('only the tests that loaded a changed file run again', async () => {
  await recordAll();
  write('public/home.js', '2');
  assert.deepEqual(toRun(), ['home']);
  write('src/cart.js', '2');                         // reached only through a source map
  assert.deepEqual(toRun(), ['cart', 'home']);
  await recordAll();
  write('tests/cart.spec.js', '2');                  // a test depends on its own file, not on other specs
  assert.deepEqual(toRun(), ['cart']);
  write('public/new-untracked.js', '1'); fs.rmSync(path.join(root, 'public/new-untracked.js'));
  await recordAll();
  write('README.md', 'y'); write('test-results/out.txt', 'z');   // docs, and the tests' own output
  assert.deepEqual(toRun(), []);
});

test('a change no test is known to load makes every test run', async () => {
  await recordAll();
  write('server/api.js', '2');
  const p = plan(root, { write: false });
  assert.deepEqual(p.run.map(r => r.id).sort(), ['cart', 'home']);
  assert.match(describe(p, { affected: true }), /all 2 recorded tests run again, because server\/api\.js changed/);
  await recordAll();
  write('tests/helper.js', '2');
  assert.deepEqual(toRun(), ['cart', 'home']);
  await recordAll();
  write('brand-new.js', '1');                        // untracked files count
  assert.deepEqual(toRun(), ['cart', 'home']);
  fs.rmSync(path.join(root, 'brand-new.js'));
  process.env.FASTER_E2E_IMPACT_IGNORE = 'server/**';
  try { await recordAll(); write('server/api.js', '3'); assert.deepEqual(toRun(), []); } finally { delete process.env.FASTER_E2E_IMPACT_IGNORE; }
});

test('a test that failed, or whose scripts map to nothing, always runs', async () => {
  await recordAll();
  await record('home', 'tests/home.spec.js', ['document /'], 'failed');
  assert.deepEqual(plan(root, { write: false }).skipped.map(r => r.id), ['cart']);   // no record: Playwright runs it
  await record('cart', 'tests/cart.spec.js', ['script /built/plain.js']);
  assert.match(plan(root, { write: false }).run[0].why, /none of its scripts maps to a file.*plain\.js/);
  await record('cart', 'tests/cart.spec.js', ['script /built/plain.js', 'script /built/cart.js']);   // a helper chunk beside a traced bundle
  assert.deepEqual(toRun(), []);
});

test('the CLI reports the plan and hands it to the command', async () => {
  await recordAll();
  write('public/home.js', '9');
  const env = { ...process.env, FASTER_E2E_SOCKET: '' };
  const cli = (...args) => spawnSync(process.execPath, [bin, ...args], { cwd: root, env, encoding: 'utf8', timeout: 20_000 });
  const j = JSON.parse(cli('affected', '--json').stdout);
  assert.deepEqual([j.run.map(r => r.id), j.skipped.map(r => r.id), j.changed], [['home'], ['cart'], ['public/home.js']]);
  const show = 'const p = JSON.parse(require("fs").readFileSync(process.env.FASTER_E2E_IMPACT_PLAN)); console.log(JSON.stringify([p.affected, Object.keys(p.skip)]))';
  const run = cli('run', '--no-slot', '--affected', '--', process.execPath, '-e', show);
  assert.match(run.stderr, /1 of 2 recorded tests run again, 1 are skipped.*Changed: public\/home\.js/);
  assert.deepEqual(JSON.parse(run.stdout), [true, ['cart']]);
  assert.deepEqual(JSON.parse(cli('run', '--no-slot', '--', process.execPath, '-e', show).stdout), [false, ['cart']]);   // records, skips nothing
  assert.equal(fs.readdirSync(plan(root, { write: false }).dir).some(f => f.startsWith('plan-')), false);
  const off = spawnSync(process.execPath, [bin, 'run', '--no-slot', '--', process.execPath, '-e', 'console.log(process.env.FASTER_E2E_IMPACT_PLAN ?? "none")'], { cwd: root, env: { ...env, FASTER_E2E_IMPACT: '0' }, encoding: 'utf8' });
  assert.equal(off.stdout.trim(), 'none');
  assert.equal(Object.keys(snapshot(root)).includes('public/home.js'), true);
});
