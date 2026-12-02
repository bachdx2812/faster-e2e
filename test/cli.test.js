import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fe2e-cli-'));
const bin = fileURLToPath(new URL('../bin/faster-e2e.js', import.meta.url));
const cli = (...args) => cliIn(home, ...args);
const cliIn = (home, ...args) => {
  const r = spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, FASTER_E2E_HOME: home, FASTER_E2E_SLOTS: '3', FASTER_E2E_SOCKET: '' } });
  if (r.error) throw new Error(`faster-e2e ${args.join(' ')} did not finish: ${r.error.message}\nstdout: ${r.stdout}\nstderr: ${r.stderr}`);
  return r;
};
after(() => { cli('stop'); fs.rmSync(home, { recursive: true, force: true }); });

test('status --json is machine readable, before and after the broker starts', () => {
  assert.deepEqual(JSON.parse(cli('status', '--json').stdout), { running: false });
  assert.equal(JSON.parse(cli('start').stdout).slots, 3);
  const s = JSON.parse(cli('status', '--json').stdout);
  assert.deepEqual([s.slots, s.active, s.queued], [3, 0, 0]);
});

test('run passes the exit code through and holds a slot meanwhile', () => {
  assert.equal(cli('run', '--', process.execPath, '-e', 'process.exit(3)').status, 3);
  const inner = cli('run', '--', process.execPath, bin, 'status', '--json');
  assert.equal(inner.status, 0);
  assert.equal(JSON.parse(inner.stdout).active, 1);
  assert.equal(JSON.parse(cli('run', '--no-slot', '--', process.execPath, bin, 'status', '--json').stdout).active, 0);
});

test('run reports a missing command, and usage errors exit 2', () => {
  assert.equal(cli('run', '--', 'no-such-command-xyz').status, 127);
  assert.equal(cli('run').status, 2);
  assert.equal(cli('bogus').status, 2);
});

test('guide prints the agent instructions', () => {
  const out = cli('guide').stdout;
  assert.match(out, /^## Running browser tests on this machine/);
  assert.match(out, /faster-e2e run -- /);
  assert.match(out, /--profile game/);
  assert.doesNotMatch(out, /\]\(#/);          // no dangling in-page links once pasted elsewhere
  assert.doesNotMatch(out, /agents:(start|end)/);
});

test('a home directory too deep for a Unix socket still gets a broker', { skip: process.platform === 'win32' }, () => {
  const deep = path.join(home, 'x'.repeat(60), 'y'.repeat(60));
  try {
    assert.equal(JSON.parse(cliIn(deep, 'start').stdout).slots, 3);
    assert.equal(JSON.parse(cliIn(deep, 'status', '--json').stdout).active, 0);
    assert.equal(JSON.parse(cli('status', '--json').stdout).served >= 0, true);   // the default-home broker is a different one
  } finally { cliIn(deep, 'stop'); }
});

test('run gives Node commands a shared compile cache, unless one is set or it is switched off', () => {
  const show = () => cli('run', '--no-slot', '--', process.execPath, '-e', 'console.log(process.env.NODE_COMPILE_CACHE ?? "none")').stdout.trim();
  assert.equal(show(), path.join(home, 'compile-cache'));
  try {
    process.env.NODE_COMPILE_CACHE = '/somewhere/else';
    assert.equal(show(), '/somewhere/else');
    delete process.env.NODE_COMPILE_CACHE;
    process.env.FASTER_E2E_COMPILE_CACHE = '0';
    assert.equal(show(), 'none');
  } finally { delete process.env.NODE_COMPILE_CACHE; delete process.env.FASTER_E2E_COMPILE_CACHE; }
});
