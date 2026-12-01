import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The broker listens on a Unix socket (a named pipe on Windows), not a TCP port, so that
// web pages and other users on the machine cannot reach it. The path lives under the home
// directory rather than TMPDIR so that sandboxed agents with different TMPDIRs share one broker.
// These are functions, read at call time: a config file may set the env vars after this module was imported.
export const home = () => process.env.FASTER_E2E_HOME || path.join(os.homedir(), '.faster-e2e');

// sockaddr_un holds 104 bytes on macOS and 108 on Linux; a longer path cannot be bound at all.
const MAX_SOCKET_PATH = 100;

export function socketPath() {
  if (process.env.FASTER_E2E_SOCKET) return process.env.FASTER_E2E_SOCKET;
  if (process.platform === 'win32') return `\\\\.\\pipe\\faster-e2e-${os.userInfo().username}`;
  const wanted = path.join(home(), 'broker.sock');
  if (Buffer.byteLength(wanted) <= MAX_SOCKET_PATH) return wanted;
  // Home directory too deep for a socket: use a short per-user directory instead, named after the
  // intended path so that every process with the same home still meets at the same broker.
  const dir = `/tmp/faster-e2e-${process.getuid()}`;
  let st;
  try { st = fs.lstatSync(dir); } catch {}
  if (st && (!st.isDirectory() || st.uid !== process.getuid()))
    throw new Error(`faster-e2e: ${dir} exists but is not a directory owned by this user; set FASTER_E2E_SOCKET to a short path`);
  return path.join(dir, createHash('sha256').update(wanted).digest('hex').slice(0, 16) + '.sock');
}
