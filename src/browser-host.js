// Chạy bằng playwright-core của chính dự án gọi tới (đường dẫn truyền qua argv) để khớp phiên bản client/server.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const server = await chromium.launchServer({ headless: true });
console.log(server.wsEndpoint());
process.on('SIGTERM', async () => { await server.close(); process.exit(0); });
