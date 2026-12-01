#!/usr/bin/env node
// faster-e2e status | start | stop | run -- <command>   (run: holds one slot while an arbitrary command runs)
import { spawn } from 'node:child_process';
import { ensureBroker, status, stop, acquireSlot } from '../src/client.js';
const [cmd, ...rest] = process.argv.slice(2);
const usage = () => { console.error('usage: faster-e2e status|start|stop|run -- <command>'); process.exit(2); };
if (cmd === 'start') console.log(await ensureBroker());
else if (cmd === 'status') console.log(await status().catch(() => 'broker is not running'));
else if (cmd === 'stop') { await stop().catch(() => {}); console.log('stopped'); }
else if (cmd === 'run') {
  const args = rest[0] === '--' ? rest.slice(1) : rest;
  if (!args.length) usage();
  const release = await acquireSlot('run: ' + args[0]);
  const p = spawn(args[0], args.slice(1), { stdio: 'inherit', shell: process.platform === 'win32' });
  p.on('error', e => { release(); console.error('faster-e2e: ' + e.message); process.exit(127); });
  p.on('exit', (code, signal) => { release(); process.exit(code ?? (signal ? 1 : 0)); });
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => p.kill(s));
} else usage();
