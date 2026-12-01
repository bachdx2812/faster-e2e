// Launched by the broker with the calling project's own playwright-core (path in argv),
// because a Playwright client can only connect to a server of the same version.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const server = await chromium.launchServer({ ...JSON.parse(process.argv[3] || '{}'), headless: true });
console.log(server.wsEndpoint());
const bye = async () => { await server.close().catch(() => {}); process.exit(0); };
process.on('SIGTERM', bye);
process.stdin.on('end', bye).on('error', bye).resume(); // broker died
