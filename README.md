# faster-e2e

[![test](https://github.com/bachdx2812/faster-e2e/actions/workflows/test.yml/badge.svg)](https://github.com/bachdx2812/faster-e2e/actions/workflows/test.yml)

Make Playwright e2e tests for web services and web games cheap enough to run from many AI coding agents on one machine.

When several agents each run `playwright test` at the same time, every one of them launches its own browser. The machine lags, tests slow down several-fold, and timing-dependent tests start failing for reasons that have nothing to do with the code. `faster-e2e` is a small wrapper around Playwright's `test` that fixes this with three things:

- **A machine-wide queue.** At most N browser tests run at once across every agent and every project (default N = CPU cores / 2, FIFO). Time spent waiting in the queue does not count against the test timeout.
- **A shared browser server.** All agents connect to one Chromium headless shell instead of launching one each. Every test still gets its own isolated context.
- **Test impact.** Each passing test is recorded with the files of your repository its pages loaded. `--affected` then skips the tests nothing has changed for.
- **An optional Lightpanda engine.** [Lightpanda](https://lightpanda.io) is a headless browser that skips rendering. One env var switches a suite to it, with no test changes.

A broker process starts automatically on first use and exits after 10 minutes of inactivity. There is nothing to run by hand.

<!-- agents:start -->
## For AI agents

You are probably one of several agents working on this machine at the same time. Everything you need to run browser tests correctly is in this section.

**The problem.** Each agent that runs browser tests launches its own browser. With several at once the machine runs out of CPU, pages slow down several-fold, and tests fail on timing even though the code is right. `faster-e2e` makes agents queue for the browser and share one, so a test is slower to start but its result can be trusted.

**The rule.** Anything that opens a browser (e2e tests, visual checks, scripted play-throughs) goes through `faster-e2e`.

### Run tests

Run from the project directory. If the package is missing and you may add dev dependencies: `npm i -D github:bachdx2812/faster-e2e`. In a pnpm or yarn project use that package manager instead (`pnpm add -D github:bachdx2812/faster-e2e`, and `pnpm exec` where the commands below say `npx`).

| You are running | Command |
|---|---|
| Playwright Test | `npx faster-e2e run --browser -- npx playwright test` |
| Playwright Test on a canvas or WebGL page | `npx faster-e2e run --browser --profile game -- npx playwright test` |
| Any other test command (pytest, Cypress, Puppeteer, a script) | `npx faster-e2e run -- <command>` |
| A build, type check or other heavy step you want queued too | `npx faster-e2e run -- <command>` |

No code changes are needed for any of these. `run` waits for a free slot, runs your command unchanged, and exits with your command's exit code.

If the project's tests already import `test` from a fixtures file that calls `fast(base)`, plain `npx playwright test` is already queued and shared: do not wrap it again.

### Run only what your change can affect

In a project whose tests use `fast()`, add `--affected` while you iterate:

```bash
npx faster-e2e run --no-slot --affected -- npx playwright test
```

Every test that passes under `faster-e2e run` is recorded with the files its pages loaded (through source maps for bundled code). With `--affected`, a test is skipped while none of those files, nor its own spec file, has changed since it passed. One line on stderr says how many tests were skipped and which changed files were counted. `npx faster-e2e affected` shows the decision for each test, with the reason, without running anything.

- Skipped tests show as `skipped` in the report. That is not a failure and not a pass: nothing was checked.
- A change to a file no test loads in the browser (server code, config, a lockfile, a helper the specs import) makes every test run. That is the safe answer, not a bug.
- New tests, tests that failed last time, and tests that were never recorded always run.
- It cannot see everything: a file the server also uses but some test only reaches through the server, a database or an environment change. **Run the whole suite, without `--affected`, before you call the work done.**
- Nothing is recorded for tests that do not use `fast()`; with `run --browser` alone, `--affected` skips nothing.

### Pick the profile

- **`service`** (default): pages built from DOM elements, such as forms, tables and dashboards.
- **`game`**: the page draws on a `<canvas>` or uses WebGL, or animates continuously. Headless Chromium draws on the CPU by default and one such page can use a whole core; `--profile game` draws on the GPU instead (measured: about 3x less CPU for one page, about 7x less with 8 agents).
- If screenshots are compared against stored baselines, keep the profile the baselines were recorded with. GPU and CPU rendering differ by a few pixels.
- **Lightpanda** (`--engine lightpanda`, or `FASTER_E2E_ENGINE=lightpanda`) is about 4x faster per test for DOM pages. It does not render, so no real screenshots, no canvas, and one browser context per connection. Use it only to iterate quickly, and re-run on Chromium before you report the work as done.

### Read the outcome

- **Exit code**: your command's own. From `faster-e2e` itself: `127` the command was not found, `2` wrong usage, `1` an error explained on stderr.
- **A long silence at the start is the queue, not a hang.** Check with `npx faster-e2e status --json`: `active` is how many slots are in use, `queued` how many wait, `waiting` who they are.
- **Allow for the wait in your own timeout.** With `run`, your command has not started while it queues, so a tool-call timeout can cut it off before any test ran. Start long suites in the background or with a generous limit. A run that was cut off while queueing measured nothing: it is not a failure, run it again.
- **A test failed.** Run it once more through the queue before touching the code. If it passes, the first failure was machine load. Do not raise timeouts, add retries or add sleeps to get past it.

### Do not

- Do not launch a headed browser or full Chrome (`headless: false`, `channel: 'chrome'`) for automated checks. Full Chrome took twice as long and used 1.6x the CPU of the headless shell.
- Do not verify a change by clicking through the app step by step with a browser tool. Write a scripted test and run it: a script takes milliseconds per step, a model-driven click takes seconds.
- Do not run `faster-e2e stop`, kill browser processes you did not start, or change `FASTER_E2E_SLOTS` while `status` shows other work (`active`, `queued` or `holds` above zero). They belong to other agents.
- Do not share an output folder. If several agents work in one checkout, give each run its own Playwright `outputDir`, or use separate git worktrees; otherwise runs delete each other's results and fail.
- Do not put browser work in `beforeAll` hooks expecting it to be queued. With `fast()`, only the test body holds a slot.

### Drive a browser interactively (CDP, MCP)

When you really need a live browser, for example to explore a page before writing the test, use the shared one instead of launching your own:

```bash
npx faster-e2e endpoint --cdp     # prints {"wsEndpoint":"ws://...","cdpEndpoint":"http://127.0.0.1:4579"}
```

Keep that command running in the background while you work and kill it when you are done; the browser stays up only while someone holds it. Point CDP tools (Puppeteer, `connectOverCDP`, an MCP browser server's CDP endpoint option) at `cdpEndpoint`; `wsEndpoint` is for Playwright's `browserType.connect()`. Create your own browser context: the default context, with its tabs and cookies, is shared with every other agent on that endpoint.

### When something goes wrong

| You see | Do |
|---|---|
| Nothing happens after starting a run | It is queued. `npx faster-e2e status --json` |
| `cannot find playwright-core` | Run from the project directory, where Playwright is installed |
| `browser host exited` | The browser is not installed: `npx playwright install chromium` |
| A Playwright version mismatch when connecting | Run from the project directory, so the shared browser is started with the project's own Playwright version |
| `Lightpanda binary not found` | Drop `--engine lightpanda`, or install `@lightpanda/browser` |
| `could not start the broker` | `~/.faster-e2e` must be writable; then `npx faster-e2e start` |
| `the shared browser is Chromium, but this project asked for firefox` (or `webkit`) | Run that project without `--browser`: `npx faster-e2e run -- npx playwright test`. It still queues, with its own browser |
| `--affected` skips nothing | The tests must use `fast()` and must have passed once under `faster-e2e run`. `npx faster-e2e affected` prints the reason for each test |
| The CDP port is taken | Set `FASTER_E2E_CDP_PORT` to a free port |
| `launchOptions` from the Playwright config have no effect | With `run --browser`, Playwright connects to the shared browser and skips them. Use `--profile` for GPU rendering, or the `fast()` wrapper, which honours them |

### Details worth knowing

- `run` holds one slot for the whole command, however many tests it contains. The `fast()` wrapper queues each test separately, which shares the machine more fairly; prefer it when you can edit the project (see [Usage](#usage)).
- With `fast()`, time spent queueing is not charged to the test's timeout.
- `run` sets `NODE_COMPILE_CACHE` for the command (unless it is already set), so Node does not re-compile the test runner's own code on every run: measured 10–15% less Node-side CPU for a Playwright run. `FASTER_E2E_COMPILE_CACHE=0` turns it off.
- The broker starts by itself on first use and exits after 10 minutes with nothing to do. A shared browser nobody uses is closed after 30 seconds.
- Agents share a queue only if they share a home directory. Agents in separate containers each get their own.
- The CDP port is open to every process on the machine. Use `--cdp` only on a machine you trust.
- Any language can talk to the broker directly: it is plain HTTP on a Unix socket, described under [Protocol](#protocol).
<!-- agents:end -->

To give these instructions to the agents working in a project, append them to the file they read:

```bash
npx faster-e2e guide >> AGENTS.md
```

## Two profiles: web services and web games

| | `service` (default) | `game` |
|---|---|---|
| For | DOM-driven web apps: forms, dashboards, CRUD | Render-heavy pages: canvas or WebGL games, animated charts |
| What costs CPU | Many browsers and Node processes at once | Each page's renderer; headless Chromium draws on the CPU by default and pins a core per page |
| What it does | Shared browser + queue | Same, plus rendering on the real GPU (`--use-angle=default`) |
| Lightpanda | Optional, for the fast inner loop | Not possible: Lightpanda does not render |

```js
export const test = fast(base);                       // web service
export const test = fast(base, { profile: 'game' });  // web game
```

or set `FASTER_E2E_PROFILE=game`. On a real 2D canvas game with 8 agents at once, the `game` profile used about 7x less CPU than the default setup and held 60 fps where the default dropped to 35 (numbers [below](#render-heavy-pages)).

Two things worth knowing for games:

- GPU rendering without the queue is not enough. Unqueued, 8 agents on the GPU averaged 60 fps but individual runs stalled to 1 fps. The `game` profile always queues.
- GPU and software rendering do not produce identical pixels. If you compare screenshots against baselines, record the baselines with the same profile.

## Install

```bash
npm i -D github:bachdx2812/faster-e2e
```

Requires `@playwright/test` 1.40+ in your project. CI runs the tests on Linux with Node 20, 22 and 24 and on macOS with Node 22; Windows is untested. TypeScript types are included.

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

Do not set `channel: 'chrome'` / `'chromium'` or `headless: false`. Full Chrome took twice the wall time and 1.6x the CPU of the headless shell in the benchmarks below.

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

The third argument takes `profile` and, if Playwright is not installed in the current working directory, where it is: `launch(chromium, options, { profile: 'game', resolveFrom: import.meta.url })`.

### Options

`fast(base, options)` accepts:

| Option | Default | Meaning |
|---|---|---|
| `queue` | `true` (`false` with Lightpanda) | Wait for a machine-wide slot before each test |
| `shared` | `true` | Connect to the shared browser server instead of launching a browser per worker |
| `engine` | `'chromium'` | `'lightpanda'` to use Lightpanda |
| `profile` | `'service'` | `'game'` for render-heavy pages |

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `FASTER_E2E_SLOTS` | CPU cores / 2 | Concurrent tests allowed (read when the broker starts) |
| `FASTER_E2E_PROFILE` | `service` | `game` for render-heavy pages |
| `FASTER_E2E_ENGINE` | `chromium` | `lightpanda` to use Lightpanda |
| `FASTER_E2E_LIGHTPANDA` | `~/.cache/lightpanda-node/lightpanda` | Path to the Lightpanda binary |
| `FASTER_E2E_SHARED` | on | `0` = each worker launches its own browser |
| `FASTER_E2E_QUEUE` | on (off with Lightpanda) | `0` = disable the queue, `1` = force it on |
| `FASTER_E2E_LP_PORT` | `4578` | Local port Lightpanda listens on |
| `FASTER_E2E_CDP_PORT` | `4579` | Local CDP port of the shared Chromium (only with `--cdp`) |
| `FASTER_E2E_HOME` | `~/.faster-e2e` | Directory holding the broker socket. If the path is too long for a Unix socket (about 100 bytes), the socket goes to `/tmp/faster-e2e-<uid>/` instead |
| `FASTER_E2E_IDLE_MS` | `600000` | Idle time before the broker shuts itself down |
| `FASTER_E2E_BROWSER_GRACE_MS` | `30000` | How long an unused shared browser is kept before it is closed |
| `FASTER_E2E_COMPILE_CACHE` | on | `0` = `faster-e2e run` does not set `NODE_COMPILE_CACHE` for the command |
| `FASTER_E2E_IMPACT` | on | `0` = record nothing and skip nothing (see [Test impact](#test-impact)) |
| `FASTER_E2E_IMPACT_IGNORE` | | Comma-separated globs of files whose changes never make a test run, for example `docs/**,*.snap` |

### CLI

```bash
npx faster-e2e run [--browser] [--no-slot] -- <cmd>   # queue any command; optionally give it the shared browser
npx faster-e2e run --affected -- <cmd>                # also skip fast() tests nothing has changed for
npx faster-e2e affected [--json]                      # which recorded tests --affected would run, and why
npx faster-e2e endpoint [--cdp]                       # print a shared browser's endpoint, hold it until killed
npx faster-e2e status [--json]                        # slots, running, queued, shared browsers
npx faster-e2e stop                                   # stop the broker and shared browsers
npx faster-e2e guide                                  # instructions to paste into AGENTS.md / CLAUDE.md
```

`run`, `endpoint` take `--profile service|game`, `--engine chromium|lightpanda` and `--cdp`. `run` is also useful for putting other heavy steps (builds, type checks) behind the same queue; it returns the command's exit code.

### Protocol

The broker speaks plain HTTP on a Unix socket (`~/.faster-e2e/broker.sock`), so any language can use it. A slot or a hold lasts exactly as long as the request stays open.

```bash
SOCK=~/.faster-e2e/broker.sock
npx faster-e2e start                                   # the broker must be running
curl -s  --unix-socket $SOCK http://x/status           # JSON status
curl -sN --unix-socket $SOCK "http://x/slot?who=me"    # prints "wait", then "go" when a slot is yours; close to release
```

| Request | Meaning |
|---|---|
| `GET /status` | `{ slots, active, queued, waiting, browsers, ... }` |
| `GET /slot?who=<label>` | Streams `wait`, then `go` once a slot is granted. The slot is released when the connection closes. |
| `GET /browser?engine=&version=&pw=&opts=` | Starts or finds a shared browser; returns `{ wsEndpoint, key }`. `pw` is the absolute path of the project's `playwright-core`, `opts` its JSON launch options. |
| `GET /hold?key=<key>` | Keeps that browser alive while the connection is open. |
| `GET /stop` | Shuts the broker and its browsers down. |

## Test impact

The cheapest test is the one that does not run. `faster-e2e run` records, for every test that passes under `fast()`, which files of the repository its pages loaded; `faster-e2e run --affected` skips a test while none of them has changed.

How a test's files are found:

- Every request the test's pages make is noted, in the test's own contexts and in any it creates with `browser.newContext()`.
- A request to the local server (or the project's `baseURL` host, or a `file:` URL) is matched to a file git knows about: by its path, or by the end of its path when the server serves a subdirectory such as `public/`.
- For scripts and stylesheets the source map is read too, so a bundle stands for the source files it was built from. Checked against a Vite dev server and a Vite production build with `build.sourcemap`; `webpack://` source paths are handled, but covered by a unit test only.

What makes a test run again:

| Change | Tests that run |
|---|---|
| A file a test loaded, or its own spec file | That test |
| A file no recorded test loads in the browser: server code, config, a lockfile, a helper imported by the specs | All of them, since nothing says which depend on it |
| Docs (`*.md`, `LICENSE`), `.github/`, the tests' output directory, anything matching `FASTER_E2E_IMPACT_IGNORE` | None |
| Nothing, but the test failed last time, is new, or none of its scripts can be traced to a file (bundles without source maps) | That test |

"Changed" means the file's content differs from when the test last passed, whether or not it was committed. Records are kept per checkout under `~/.faster-e2e/impact/`, so git worktrees do not mix.

Limits. The record only knows what the browser loaded. A file used by both the browser and the server is tied to the tests that loaded it in the browser; a test that reaches it only through the server is not re-run for it. A bundle without a source map is invisible: if some of a page's bundles have maps and others do not, only the mapped ones count. State outside the repository (a database, environment variables, a service the app calls) is not seen at all. Use `--affected` for the loop while you work, and run the whole suite before merging.

Measured on 30 small tests (two spec files, two workers, shared browser, mean of 10 runs each): recording added 3% to the run (1.20 s to 1.24 s). With nothing changed, `--affected` finished in 0.41 s. With a change touching one of the two spec files' pages, 15 tests ran and 15 were skipped, in 1.10 s: the tests that remained were all in one file, so one worker ran them in sequence. The saving in wall time depends on how the remaining tests spread over workers; the saving in browser work is the share of tests skipped.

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

Apple M5, 10 cores, 24 GB, Playwright 1.65, Lightpanda 1.1.0-nightly, version 0.3.3 of this package, on an otherwise idle machine (each run records whether another session's browser was running; none was). Each agent runs a real `playwright test` with 6 tests (log in, load 300 rows, add 3 items, toggle one) against a small local app. RAM is summed RSS, which double-counts shared pages and includes Playwright's own Node processes, so treat it as relative.

**16 agents, Chromium** (`node bench/bench2.js`):

| Setup | Wall time | CPU | Peak RAM | Browser processes | Median test | Slowest test |
|---|---|---|---|---|---|---|
| 1 agent (baseline) | 2.2 s | 1.1 s | 0.7 GB | 4 | 212 ms | 246 ms |
| Full Chrome, no queue | 13.3 s | 69 s | 14.0 GB | 144 | 775 ms | 1260 ms |
| Headless shell, no queue | 6.5 s | 43 s | 10.9 GB | 63 | 513 ms | 844 ms |
| Queue, 5 slots | 8.7 s | 37 s | 9.9 GB | 53 | 276 ms | 383 ms |
| Queue, 5 slots + shared browser | 9.0 s | 35 s | 7.1 GB | 8 | 287 ms | 414 ms |
| Queue, 8 slots | 7.6 s | 40 s | 10.3 GB | 56 | 351 ms | 542 ms |
| Queue, 8 slots + shared browser | 7.4 s | 38 s | 7.5 GB | 11 | 360 ms | 491 ms |

**Lightpanda** (`LP=1 node bench/bench2.js`, a separate run):

| Setup | Wall time | CPU | Peak RAM | Median test | Slowest test |
|---|---|---|---|---|---|
| 1 agent, headless shell | 2.0 s | 1.5 s | 0.7 GB | 213 ms | 228 ms |
| 1 agent, Lightpanda | 1.1 s | 0.9 s | 0.5 GB | 54 ms | 82 ms |
| 16 agents, headless shell, no queue | 7.1 s | 45 s | 10.9 GB | 587 ms | 985 ms |
| 16 agents, Chromium + queue (5) + shared browser | 8.7 s | 34 s | 7.1 GB | 297 ms | 362 ms |
| 16 agents, Lightpanda, no queue | 3.4 s | 25 s | 6.7 GB | 241 ms | 375 ms |
| 16 agents, Lightpanda + queue (5) | 3.4 s | 25 s | 6.6 GB | 209 ms | 325 ms |
| 16 agents, Lightpanda + queue (10) | 3.6 s | 27 s | 6.6 GB | 236 ms | 341 ms |

What the numbers say (web services):

- Dropping full Chrome for the headless shell is the largest single win: half the wall time, 40% less CPU.
- The queue does not make the total run faster. With 5 slots the run takes about 35% longer, with 8 slots about 15% longer. What it buys is per-test timing close to a machine with one agent on it: with 5 slots the median test took 1.3x the single-agent time instead of 2.4x, and the slowest test 414 ms instead of 844 ms. That margin is what keeps timing-sensitive tests from failing under load.
- The shared browser cuts RAM by about a third and browser processes from 63 to 8. CPU drops by about 20% with the queue and shared browser together.
- Lightpanda is about 4x faster per test for a single agent, and with 16 agents it halves wall time and uses about 45% less CPU than the headless shell. The queue neither helps nor hurts it, so it is off by default for that engine.
- The sample app is very light. Expect different ratios on a real app, and measure before relying on these.

### Render-heavy pages

8 agents, each loading a real 2D canvas game build at 1920x1080 three times and playing it for 3 seconds, driven through the Playwright library (`node bench/heavy.js --dir <build> --agents 8 --slots 5`). Frames per second is what the page itself saw; a healthy run is 60. Idle machine, default slot count (5).

| Setup | Wall time | CPU | Peak RAM | Median fps | Worst fps |
|---|---|---|---|---|---|
| Private browser each, default rendering | 14.3 s | 102 s | 5.3 GB | 35.2 | 33.4 |
| Shared browser, no queue | 14.1 s | 23 s | 4.3 GB | 11.9 | 10.9 |
| Shared + queue (5 slots), default rendering | 22.7 s | 31 s | 3.2 GB | 19.9 | 16.2 |
| Private + GPU, no queue | 13.9 s | 18 s | 4.2 GB | 60.0 | 56.3 |
| Shared + GPU + queue (5 slots) | 22.9 s | 15 s | 2.3 GB | 59.9 | 59.7 |

The last row is what the `game` profile does. A single agent used 3.8 s of CPU with default rendering and 1.4 s on the GPU.

- A shared browser with default rendering is the worst option, with or without the queue: every page competes inside one browser's software renderer. Private browsers with default rendering did better but still fell to 35 fps, at seven times the CPU.
- The GPU is what restores the frame rate and cuts CPU about 6x. On an idle machine it held up even without the queue; in an earlier run with another agent's browser active on the machine, the same setup stalled to 1.2 fps at its worst while the queued one stayed at 59.7.
- The `game` profile (GPU, shared browser, queue) gives the steadiest frames at about a seventh of the CPU and under half the RAM of the default setup, and takes about 60% longer in wall time. `shared: false` with the `game` profile trades that back: faster, with more RAM.

## Caveats

- Agents that share one checkout need separate Playwright `outputDir`s. Otherwise they delete each other's results directory and tests fail. Separate git worktrees avoid this.
- The shared browser applies to Chromium only. With `fast()`, Firefox and WebKit projects launch their own browser as usual and still go through the queue. `faster-e2e run --browser` points every project at the shared Chromium; a Firefox or WebKit project in that run is refused with an error naming the fix, instead of silently running on Chromium. Run those projects with plain `faster-e2e run --`. WebKit was checked this way on macOS; Firefox and Windows have not been run. Each Playwright version and each distinct set of launch options gets its own browser server, since client and server versions must match. A shared browser nobody is connected to is closed after 30 seconds.
- A shared browser means agents share one browser process. If your tests measure frame rate or CPU of the page itself, other agents' pages in the same browser can skew that; use `shared: false` (or `FASTER_E2E_SHARED=0`) and rely on the queue.
- The queue only governs browser tests. Dev servers, builds and type checks from other agents still compete for CPU unless you wrap them in `faster-e2e run --`.
- Every test wrapped by `fast()` takes a slot, including tests that never open a page. Import Playwright's plain `test` in API-only spec files.
- `--affected` skips a test on the evidence of what its pages loaded last time. It cannot see server-only dependencies or state outside the repository; see [Test impact](#test-impact) for the limits.
- Only the test body is queued. Browser work in `beforeAll` hooks or worker-scoped fixtures runs outside a slot.
- If the shared browser crashes, every test connected to it fails at once. Playwright then starts fresh workers, which get a new browser.
- Agents must share the same home directory to share one broker. Agents in separate containers or with different `HOME`s each get their own queue.

## How it works

The broker is a small HTTP server on a Unix socket in `~/.faster-e2e` (a named pipe on Windows), so it is not reachable from web pages or other users. A test asks for a slot by opening a request that stays open for the duration of the test; the slot is released when the connection closes, so a crashed or killed test can never leak one. For the shared browser, the broker launches a Playwright browser server using the calling project's own `playwright-core`, and workers connect to it over WebSocket. Workers keep a connection to the broker open while they use a shared browser, so the broker never idles out mid-run.

## Development

```bash
npm test                      # broker and queue tests (no browser needed)
npm run test:e2e              # the Playwright wrapper against a real Chromium
node bench/bench2.js          # 16-agent benchmark, Chromium
node bench/heavy.js           # render-heavy page; --dir <built app> to use your own
LP=1 node bench/bench2.js     # same, with Lightpanda
```

## License

[MIT](LICENSE)
