// Browser server dùng chung: 1 Chromium headless shell cho mọi agent
import { chromium } from 'playwright';
const server = await chromium.launchServer({ headless: true, port: +(process.env.BPORT || 4598), wsPath: 'e2e' });
console.log(server.wsEndpoint());
