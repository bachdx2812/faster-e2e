## Running e2e tests on this machine (faster-e2e)

Several agents share this machine. Browser tests must go through `faster-e2e` so they queue instead of
competing for CPU. A test that fails only when the machine is busy is not a real failure; a queued one is slower but correct.

- Run any e2e or browser command through the queue. It waits its turn, then runs normally and returns the command's exit code:

      npx faster-e2e run -- <your test command>

- Playwright Test suites: add `--browser` to reuse the shared headless browser instead of launching one (no code change):

      npx faster-e2e run --browser -- npx playwright test

- Render-heavy pages (canvas or WebGL games): add `--profile game` so the page is drawn on the GPU:

      npx faster-e2e run --browser --profile game -- npx playwright test

- Tools that drive a browser over CDP (Puppeteer, `connectOverCDP`, MCP browser servers): get an endpoint and
  point the tool at `cdpEndpoint`. Keep the command running while you use the browser; kill it when done:

      npx faster-e2e endpoint --cdp          # prints {"wsEndpoint": "...", "cdpEndpoint": "http://127.0.0.1:4579"}

- Check the queue with `npx faster-e2e status --json`. A long wait is normal when other agents are testing.

Rules:
- Never start a headed browser or full Chrome for automated checks; never run browser tests outside the queue.
- Do not raise timeouts or add retries to get past a failure before re-running the test through the queue.
- Write scripted tests and run them; do not click through the app step by step to verify a change.
- If agents share one checkout, give each run its own Playwright `outputDir`.
