import type { TestType, BrowserType, Browser, LaunchOptions } from '@playwright/test';

export interface FastOptions {
  /** Wait for a machine-wide slot before each test. Default: true (false with Lightpanda). */
  queue?: boolean;
  /** Connect Chromium workers to the shared browser server. Default: true. */
  shared?: boolean;
  /** Browser engine. Default: 'chromium'. */
  engine?: 'chromium' | 'lightpanda';
  /** 'service' (default) for DOM-driven web apps, 'game' for render-heavy pages (canvas, WebGL): renders on the GPU. */
  profile?: 'service' | 'game';
}

/** Chromium flags the 'game' profile adds. */
export const gameArgs: string[];

/** Wraps Playwright's `test` with the machine-wide queue and the shared browser. */
export function fast<T extends TestType<any, any>>(base: T, options?: FastOptions): T;

/** Recommended `use` settings for agent-run suites. */
export const fastUse: {
  headless: true;
  video: 'off';
  trace: 'retain-on-failure';
  screenshot: 'only-on-failure';
  contextOptions: { reducedMotion: 'reduce' };
};

/**
 * For scripts that use the Playwright library directly: a drop-in for `chromium.launch(options)`.
 * Connects to the shared browser when the options allow it, otherwise launches a private one.
 */
export function launch(
  chromium: BrowserType,
  options?: LaunchOptions,
  extra?: { engine?: 'chromium' | 'lightpanda'; profile?: 'service' | 'game'; /** Directory, file path or import.meta.url of the project that has Playwright installed. Default: cwd. */ resolveFrom?: string | URL },
): Promise<Browser>;

/**
 * Finds (or starts) the shared browser and holds it until `release()` is called.
 * `wsEndpoint` speaks the Playwright protocol (Chromium) or CDP (Lightpanda);
 * `cdpEndpoint` is set for Lightpanda, and for Chromium when `cdp: true`.
 */
export function endpoint(options?: {
  engine?: 'chromium' | 'lightpanda'; profile?: 'service' | 'game'; cdp?: boolean; args?: string[]; resolveFrom?: string | URL;
}): Promise<{ wsEndpoint: string; cdpEndpoint: string | null; release: () => void }>;

/** Runs `fn` while holding one machine-wide slot. */
export function withSlot<T>(fn: () => T | Promise<T>, who?: string): Promise<T>;

export interface BrokerStatus {
  pid: number; slots: number; active: number; queued: number; holds: number;
  served: number; maxWaitMs: number; waiting: string[];
  browsers: { key: string; holders: number }[];
}
export function ensureBroker(): Promise<BrokerStatus>;
export function status(): Promise<BrokerStatus>;
export function stop(): Promise<unknown>;
/** Waits for a slot; resolves to a function that releases it. */
export function acquireSlot(who?: string): Promise<() => void>;
