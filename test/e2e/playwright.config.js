import { defineConfig } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';
import { fastUse } from '../../src/index.js';

// An isolated broker for this run, so the suite never touches the developer's real one.
// A fixed path: Playwright loads this config in more than one process, and they must all agree on it.
process.env.FASTER_E2E_HOME = path.join(os.tmpdir(), 'faster-e2e-selftest');
process.env.FASTER_E2E_SLOTS ||= '2';
process.env.FASTER_E2E_CDP_PORT ||= '4589'; // not the default, so a developer's own shared browser is left alone

export default defineConfig({
  testDir: '.', workers: 3, fullyParallel: true, reporter: 'list', timeout: 30_000,
  outputDir: path.join(process.env.FASTER_E2E_HOME, 'results'),
  globalTeardown: './teardown.js',
  use: { ...fastUse, trace: 'off' },
});
