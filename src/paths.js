import os from 'node:os';
import path from 'node:path';

// The broker listens on a Unix socket (a named pipe on Windows), not a TCP port, so that
// web pages and other users on the machine cannot reach it. The path lives under the home
// directory rather than TMPDIR so that sandboxed agents with different TMPDIRs share one broker.
// These are functions, read at call time: a config file may set the env vars after this module was imported.
export const home = () => process.env.FASTER_E2E_HOME || path.join(os.homedir(), '.faster-e2e');
export const socketPath = () => process.env.FASTER_E2E_SOCKET ||
  (process.platform === 'win32' ? `\\\\.\\pipe\\faster-e2e-${os.userInfo().username}` : path.join(home(), 'broker.sock'));
