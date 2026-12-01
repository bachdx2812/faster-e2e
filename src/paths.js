import os from 'node:os';
import path from 'node:path';

// The broker listens on a Unix socket (a named pipe on Windows), not a TCP port, so that
// web pages and other users on the machine cannot reach it. The path lives under the home
// directory rather than TMPDIR so that sandboxed agents with different TMPDIRs share one broker.
export const HOME = process.env.FASTER_E2E_HOME || path.join(os.homedir(), '.faster-e2e');
export const SOCKET = process.env.FASTER_E2E_SOCKET ||
  (process.platform === 'win32' ? `\\\\.\\pipe\\faster-e2e-${os.userInfo().username}` : path.join(HOME, 'broker.sock'));
