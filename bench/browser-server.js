// A shared browser server: one Chromium headless shell for every agent
import { chromium } from 'playwright';
const server = await chromium.launchServer({ headless: true, port: +(process.env.BPORT || 4598), wsPath: 'e2e' });
console.log(server.wsEndpoint());
