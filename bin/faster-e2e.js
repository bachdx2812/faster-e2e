#!/usr/bin/env node
// faster-e2e status | start | stop | run -- <command>   (run: holds one slot while an arbitrary command runs)
import { spawn } from 'node:child_process';
import { ensureBroker, status, stop, acquireSlot } from '../src/client.js';
const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'start') console.log(await ensureBroker());
else if (cmd === 'status') console.log(await status().catch(() => 'broker is not running'));
else if (cmd === 'stop') { await stop().catch(() => {}); console.log('stopped'); }
else if (cmd === 'run') {
  const args = rest[0] === '--' ? rest.slice(1) : rest;
  const release = await acquireSlot('run:' + args[0]);
  const p = spawn(args[0], args.slice(1), { stdio: 'inherit' });
  p.on('exit', code => { release(); process.exit(code ?? 1); });
} else { console.log('usage: faster-e2e status|start|stop|run -- <command>'); process.exit(1); }
