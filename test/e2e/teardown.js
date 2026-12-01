import fs from 'node:fs';
import { stop } from '../../src/index.js';
export default async () => { await stop().catch(() => {}); fs.rmSync(process.env.FASTER_E2E_HOME, { recursive: true, force: true }); };
