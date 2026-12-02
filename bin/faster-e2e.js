#!/usr/bin/env node
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { ensureBroker, status, stop, acquireSlot, endpoint } from '../src/index.js';
import path from 'node:path';
import { home } from '../src/paths.js';
import { repoRoot, plan, describe } from '../src/impact.js';

const HELP = `faster-e2e — machine-wide e2e queue and shared browser

  faster-e2e run [options] -- <command>   run any command while holding one queue slot
      --browser        also give the command a shared browser (sets the env vars below)
      --no-slot        do not queue, only share the browser
      --affected       skip tests whose loaded files have not changed since they last passed (tests using fast())
  faster-e2e affected [--json]            show which recorded tests --affected would run, and why
  faster-e2e endpoint [options]           print a shared browser's endpoint as JSON and keep it alive until killed
  faster-e2e status [--json]              slots, running, queued, shared browsers
  faster-e2e start | stop                 start or stop the broker
  faster-e2e guide                        print instructions to paste into AGENTS.md / CLAUDE.md

  browser options:  --profile service|game   --engine chromium|lightpanda   --cdp (Chromium: also expose CDP)

  env vars set by "run --browser":
      PW_TEST_CONNECT_WS_ENDPOINT   Playwright Test connects to the shared browser with no code change (Chromium)
      FASTER_E2E_WS_ENDPOINT        the same endpoint, for your own scripts
      FASTER_E2E_CDP_ENDPOINT       CDP endpoint (with --cdp or --engine lightpanda)`;

const argv = process.argv.slice(2), cmd = argv.shift();
const split = argv.indexOf('--'), own = split < 0 ? argv : argv.slice(0, split), rest = split < 0 ? [] : argv.slice(split + 1);
const flag = n => own.includes('--' + n);
const opt = n => { const i = own.indexOf('--' + n); return i >= 0 ? own[i + 1] : undefined; };
const browserOpts = () => ({ engine: opt('engine'), profile: opt('profile'), cdp: flag('cdp') });
const die = (msg, code = 2) => { console.error(msg); process.exit(code); };

try {
  if (cmd === 'start') console.log(JSON.stringify(await ensureBroker()));
  else if (cmd === 'status') { const s = await status().catch(() => null); console.log(flag('json') ? JSON.stringify(s ?? { running: false }) : s ?? 'broker is not running'); }
  else if (cmd === 'stop') { await stop().catch(() => {}); console.log('stopped'); }
  else if (cmd === 'guide') { // the "For AI agents" section of the README, with in-page links pointed at the repository
    const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    const section = readme.split('<!-- agents:start -->')[1].split('<!-- agents:end -->')[0].trim();
    process.stdout.write(section.replace('## For AI agents', '## Running browser tests on this machine (faster-e2e)').replace(/\]\(#/g, '](https://github.com/bachdx2812/faster-e2e#') + '\n');
  }
  else if (cmd === 'endpoint') {
    const { wsEndpoint, cdpEndpoint } = await endpoint(browserOpts());
    console.log(JSON.stringify({ wsEndpoint, cdpEndpoint }));
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0));
    setInterval(() => {}, 1 << 30); // hold the browser until this process is killed
  }
  else if (cmd === 'run') {
    if (!rest.length) die(HELP);
    const env = { ...process.env };
    // Node's on-disk compile cache: every run otherwise re-compiles the test runner's own JavaScript
    // (measured: 10-15% of the Node-side CPU of a Playwright run). Older Node versions ignore the variable.
    if (!env.NODE_COMPILE_CACHE && process.env.FASTER_E2E_COMPILE_CACHE !== '0') env.NODE_COMPILE_CACHE = path.join(home(), 'compile-cache');
    // Test impact: fast() records what each passing test loads; --affected skips the ones nothing changed for.
    let planFile;
    if (process.env.FASTER_E2E_IMPACT !== '0') try {
      const root = repoRoot();
      if (!root) { if (flag('affected')) console.error('faster-e2e: --affected needs a git repository; running everything.'); }
      else {
        const p = plan(root), note = describe(p, { affected: flag('affected') });
        if (note) console.error(note);
        planFile = path.join(p.dir, `plan-${process.pid}.json`);
        fs.writeFileSync(planFile, JSON.stringify({ root: p.root, dir: p.dir, snapshot: p.snapshot, skip: p.skip, affected: flag('affected') }));
        env.FASTER_E2E_IMPACT_PLAN = planFile;
      }
    } catch (e) { if (flag('affected')) console.error('faster-e2e: --affected is off, running everything: ' + e.message); }
    const done = () => { if (planFile) fs.rmSync(planFile, { force: true }); release(); };
    if (flag('browser')) {
      const b = await endpoint(browserOpts());
      env.FASTER_E2E_WS_ENDPOINT = b.wsEndpoint;
      if (b.cdpEndpoint) env.FASTER_E2E_CDP_ENDPOINT = b.cdpEndpoint;
      if ((opt('engine') || process.env.FASTER_E2E_ENGINE || 'chromium') === 'chromium') env.PW_TEST_CONNECT_WS_ENDPOINT = b.wsEndpoint;
    }
    const release = flag('no-slot') ? () => {} : await acquireSlot('run: ' + rest.join(' ').slice(0, 60));
    const p = spawn(rest[0], rest.slice(1), { stdio: 'inherit', env, shell: process.platform === 'win32' });
    p.on('error', e => { done(); die('faster-e2e: ' + e.message, 127); });
    p.on('exit', (code, signal) => { done(); process.exit(code ?? (signal ? 1 : 0)); });
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => p.kill(s));
  }
  else if (cmd === 'affected') {
    const root = repoRoot();
    if (!root) die('faster-e2e: not inside a git repository', 1);
    const p = plan(root, { write: false });
    if (flag('json')) console.log(JSON.stringify({ run: p.run, skipped: p.skipped, changed: p.changed }));
    else {
      for (const r of p.run) console.log(`run   ${r.file} › ${r.title}\n      ${r.why}`);
      for (const r of p.skipped) console.log(`skip  ${r.file} › ${r.title}`);
      console.log(`${p.run.length} to run, ${p.skipped.length} to skip` + (p.run.length + p.skipped.length ? '' : ' (nothing recorded yet)'));
    }
  }
  else if (cmd === 'help' || cmd === '--help' || cmd === '-h') console.log(HELP);
  else die(HELP);
} catch (e) { die(String(e.message || e), 1); }
