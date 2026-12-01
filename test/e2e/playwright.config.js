import { defineConfig } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fastUse } from '../../src/index.js';

// An isolated broker for this run, so the suite never touches the developer's real one.
process.env.FASTER_E2E_HOME ||= fs.mkdtempSync(path.join(os.tmpdir(), 'fe2e-e2e-'));
process.env.FASTER_E2E_SLOTS ||= '2';

export default defineConfig({
  testDir: '.', workers: 3, fullyParallel: true, reporter: 'list', timeout: 30_000,
  outputDir: path.join(process.env.FASTER_E2E_HOME, 'results'),
  globalTeardown: './teardown.js',
  use: { ...fastUse, trace: 'off' },
});
