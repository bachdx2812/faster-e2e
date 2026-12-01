import fs from 'node:fs';
import { test } from './fixtures.js';
import { runFlow } from '../flow.js';
for (let i = 0; i < 6; i++) test('flow ' + i, async ({ page }) => {
  const s = performance.now();
  await runFlow(page, process.env.BASE);
  if (process.env.DUR_FILE) fs.appendFileSync(process.env.DUR_FILE, (performance.now() - s).toFixed(0) + '\n');
});
