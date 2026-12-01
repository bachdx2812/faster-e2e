// Launched by the broker with the calling project's own playwright-core (path in argv),
// because a Playwright client can only connect to a server of the same version.
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const server = await chromium.launchServer({ ...JSON.parse(process.argv[3] || '{}'), headless: true });

// Clients connect through this gate rather than to the browser server directly. A Playwright
// client names the browser it expects; the server ignores that, so a Firefox or WebKit project
// pointed here would silently run on Chromium and report results for the wrong engine. The gate
// refuses those connections and passes everything else through untouched.
const target = new URL(server.wsEndpoint());
const gate = http.createServer((req, res) => { res.writeHead(404); res.end(); });
gate.on('upgrade', (req, client, head) => {
  const wanted = [].concat(req.headers['x-playwright-browser'] || [])[0];
  if (wanted && wanted !== 'chromium') {
    const body = `faster-e2e: the shared browser is Chromium, but this project asked for ${wanted}. ` +
      'Run it without --browser (plain "faster-e2e run -- <command>"), or unset PW_TEST_CONNECT_WS_ENDPOINT.';
    return client.end(`HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
  }
  const upstream = net.connect({ port: +target.port, host: target.hostname.replace(/^\[|\]$/g, ''), autoSelectFamily: true }, () => {
    let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    upstream.write(raw + '\r\n');
    if (head.length) upstream.write(head);
    client.pipe(upstream); upstream.pipe(client);
  });
  for (const s of [client, upstream]) { s.setNoDelay(true); s.on('error', () => {}); }
  client.on('close', () => upstream.destroy());
  upstream.on('close', () => client.destroy());
});
await new Promise(r => gate.listen(0, '127.0.0.1', r));
console.log(`ws://127.0.0.1:${gate.address().port}${target.pathname}`);

const bye = async () => { await server.close().catch(() => {}); process.exit(0); };
process.on('SIGTERM', bye);
process.stdin.on('end', bye).on('error', bye).resume(); // broker died
