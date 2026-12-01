import { defineConfig } from '@playwright/test';
import { fastUse } from '../../src/index.js';
export default defineConfig({
  testDir: '.', workers: 1, outputDir: process.env.OUT_DIR || 'test-results', reporter: 'dot', timeout: 30_000,
  use: { ...fastUse, trace: 'off', ...(process.env.CHANNEL ? { channel: process.env.CHANNEL } : {}) },
});
