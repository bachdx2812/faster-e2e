# faster-e2e

Make Playwright e2e tests cheap enough to run from many AI coding agents on one machine.

When several agents each run `playwright test` at the same time, every one of them launches its own browser. The machine lags, tests slow down several-fold, and timing-dependent tests start failing for reasons that have nothing to do with the code. `faster-e2e` is a small wrapper around Playwright's `test` that fixes this with three things:

- **A machine-wide queue.** At most N browser tests run at once across every agent and every project (default N = CPU cores / 2, FIFO). Time spent waiting in the queue does not count against the test timeout.
- **A shared browser server.** All agents connect to one Chromium headless shell instead of launching one each. Every test still gets its own isolated context.
- **An optional Lightpanda engine.** [Lightpanda](https://lightpanda.io) is a headless browser that skips rendering. One env var switches a suite to it, with no test changes.

A broker process starts automatically on first use and exits after 10 minutes of inactivity. There is nothing to run by hand.

## Install

```bash
npm i -D github:bachdx2812/faster-e2e
```

Requires `@playwright/test` 1.40+ in your project. Developed and tested on Node 26 on macOS; Linux should behave the same, Windows is untested. TypeScript types are included.

## Usage

Wrap Playwright's `test` once:

```js
// e2e/fixtures.js
import { test as base, expect } from '@playwright/test';
import { fast } from 'faster-e2e';

export const test = fast(base);
export { expect };
```

Use the recommended settings in your config:

```js
// playwright.config.js
import { defineConfig } from '@playwright/test';
import { fastUse } from 'faster-e2e';

export default defineConfig({ use: { ...fastUse } });
```

Then import `test` from `./fixtures.js` in your spec files instead of from `@playwright/test`.

Do not set `channel: 'chrome'` / `'chromium'` or `headless: false`. Full Chrome used about twice the CPU and wall time of the headless shell in the benchmarks below.

Launch settings are respected. Projects that set `launchOptions.args`, `channel`, `ignoreDefaultArgs` or `chromiumSandbox` share one browser per distinct combination. Settings a shared server cannot honour (`headless: false`, `proxy`, `env`, `executablePath`, ...) give that project a private browser, as without faster-e2e. The queue applies either way.

### Scripts that use the Playwright library

If your scripts call `chromium.launch()` themselves instead of using Playwright Test, swap in `launch`:

```js
import { chromium } from 'playwright';
import { launch, withSlot } from 'faster-e2e';

const browser = await launch(chromium, { args: ['--use-angle=default'] }); // shared when the options allow it
const page = await (await browser.newContext()).newPage();
await withSlot(async () => {            // optional: hold a machine-wide slot for the heavy part
  await page.goto('http://localhost:4173');
  // ...
});
await browser.close();                  // disconnects; the shared browser stays up for other agents
```

If Playwright is not installed in the current working directory, pass where it is: `launch(chromium, options, { resolveFrom: import.meta.url })`.

### Options

`fast(base, options)` accepts:

| Option | Default | Meaning |
|---|---|---|
| `queue` | `true` (`false` with Lightpanda) | Wait for a machine-wide slot before each test |
| `shared` | `true` | Connect to the shared browser server instead of launching a browser per worker |
| `engine` | `'chromium'` | `'lightpanda'` to use Lightpanda |

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `FASTER_E2E_SLOTS` | CPU cores / 2 | Concurrent tests allowed (read when the broker starts) |
| `FASTER_E2E_ENGINE` | `chromium` | `lightpanda` to use Lightpanda |
| `FASTER_E2E_LIGHTPANDA` | `~/.cache/lightpanda-node/lightpanda` | Path to the Lightpanda binary |
| `FASTER_E2E_SHARED` | on | `0` = each worker launches its own browser |
| `FASTER_E2E_QUEUE` | on (off with Lightpanda) | `0` = disable the queue, `1` = force it on |
| `FASTER_E2E_LP_PORT` | `4578` | Local port Lightpanda listens on |
| `FASTER_E2E_HOME` | `~/.faster-e2e` | Directory holding the broker socket |
| `FASTER_E2E_IDLE_MS` | `600000` | Idle time before the broker shuts itself down |
| `FASTER_E2E_BROWSER_GRACE_MS` | `30000` | How long an unused shared browser is kept before it is closed |

### CLI

```bash
npx faster-e2e status          # slots, running, queued
npx faster-e2e stop            # stop the broker and shared browsers
npx faster-e2e run -- <cmd>    # hold one slot while any command runs
```

`run` is useful for putting other heavy steps (builds, type checks) behind the same queue.

## Lightpanda engine

```bash
FASTER_E2E_ENGINE=lightpanda npx playwright test
```

You need the Lightpanda binary. The simplest way is `npm i -D @lightpanda/browser`; its install script downloads the binary, so your package manager may ask you to approve that script first.

A reasonable workflow is to let agents iterate against Lightpanda and re-run on Chromium before calling the work done.

Limits found while probing (`bench/lp-probe.js`):

- One browser context per connection. A test that calls `browser.newContext()` a second time (for example, to simulate two users) fails.
- Screenshots are returned but are not a real rendering of the page.
- Only a vanilla-JS sample app was tested. Real React/Next apps may hit unsupported web APIs.

Visibility checks (`hidden`, `display:none`, `visibility:hidden`), clicking a covered button (correctly times out), `page.route`, `localStorage`, `storageState`, `getByRole`, and multiple pages in one context all behaved correctly on the probe page.

## Benchmarks

Apple M5, 10 cores, 24 GB, Playwright 1.65, Lightpanda 1.1.0-nightly. Each agent runs a real `playwright test` with 6 tests (log in, load 300 rows, add 3 items, toggle one) against a small local app. RAM is summed RSS, which double-counts shared pages and includes Playwright's own Node processes, so treat it as relative.

**16 agents, Chromium** (`node bench/bench2.js`):

| Setup | Wall time | CPU | Peak RAM | Browser processes | Median test | Slowest test |
|---|---|---|---|---|---|---|
| 1 agent (baseline) | 2.2 s | 1.6 s | 0.7 GB | 4 | 229 ms | 247 ms |
| Full Chrome, no queue | 24.8 s | 120 s | 13.9 GB | 144 | 1540 ms | 2728 ms |
| Headless shell, no queue | 11.3 s | 62 s | 10.6 GB | 64 | 855 ms | 1769 ms |
| Queue, 5 slots | 12.8 s | 53 s | 9.7 GB | 53 | 367 ms | 593 ms |
| Queue, 5 slots + shared browser | 14.2 s | 56 s | 7.0 GB | 8 | 420 ms | 549 ms |
| Queue, 8 slots + shared browser | 11.8 s | 54 s | 7.2 GB | 11 | 555 ms | 1118 ms |

**Lightpanda** (`LP=1 node bench/bench2.js`, a separate run under different machine load, so compare within this table only):

| Setup | Wall time | CPU | Peak RAM | Median test | Slowest test |
|---|---|---|---|---|---|
| 1 agent, headless shell | 2.2 s | 1.6 s | 0.7 GB | 229 ms | 232 ms |
| 1 agent, Lightpanda | 1.1 s | 0.9 s | 0.5 GB | 58 ms | 66 ms |
| 16 agents, headless shell, no queue | 7.2 s | 40 s | 9.2 GB | 543 ms | 942 ms |
| 16 agents, Chromium + queue (5) + shared browser | 9.1 s | 34 s | 7.0 GB | 292 ms | 385 ms |
| 16 agents, Lightpanda, no queue | 5.8 s | 28 s | 6.2 GB | 281 ms | 536 ms |
| 16 agents, Lightpanda + queue (5) | 11.9 s | 31 s | 6.4 GB | 294 ms | 665 ms |

What the numbers say:

- Dropping full Chrome for the headless shell is the largest single win.
- The queue does not make the total run faster; with 5 slots it is 13–26% slower. What it buys is stable per-test timing (slowest test 549 ms instead of 1769 ms) and a machine that stays responsive.
- The shared browser cuts RAM by about a third and browser processes from 64 to 8, but not CPU.
- Lightpanda is about 4x faster per test for a single agent. With 16 agents the gain shrinks to about 20% wall time and 30% CPU. The queue makes Lightpanda slower, so it is off by default for that engine.
- The sample app is very light. Expect different ratios on a real app, and measure before relying on these.

## Caveats

- Agents that share one checkout need separate Playwright `outputDir`s. Otherwise they delete each other's results directory and tests fail. Separate git worktrees avoid this.
- The shared browser applies to Chromium only. Other browsers launch normally. Each Playwright version and each distinct set of launch options gets its own browser server, since client and server versions must match. A shared browser nobody is connected to is closed after 30 seconds.
- A shared browser means agents share one browser process. If your tests measure frame rate or CPU of the page itself, other agents' pages in the same browser can skew that; use `shared: false` (or `FASTER_E2E_SHARED=0`) and rely on the queue.
- The queue only governs browser tests. Dev servers, builds and type checks from other agents still compete for CPU unless you wrap them in `faster-e2e run --`.
- Only the test body is queued. Browser work in `beforeAll` hooks or worker-scoped fixtures runs outside a slot.
- If the shared browser crashes, every test connected to it fails at once. Playwright then starts fresh workers, which get a new browser.
- Agents must share the same home directory to share one broker. Agents in separate containers or with different `HOME`s each get their own queue.

## How it works

The broker is a small HTTP server on a Unix socket in `~/.faster-e2e` (a named pipe on Windows), so it is not reachable from web pages or other users. A test asks for a slot by opening a request that stays open for the duration of the test; the slot is released when the connection closes, so a crashed or killed test can never leak one. For the shared browser, the broker launches a Playwright browser server using the calling project's own `playwright-core`, and workers connect to it over WebSocket. Workers keep a connection to the broker open while they use a shared browser, so the broker never idles out mid-run.

## Development

```bash
npm test                      # broker and queue tests (no browser needed)
node bench/bench2.js          # 16-agent benchmark, Chromium
node bench/heavy.js           # render-heavy page; --dir <built app> to use your own
LP=1 node bench/bench2.js     # same, with Lightpanda
```

## License

[MIT](LICENSE)
