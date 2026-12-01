import type { TestType } from '@playwright/test';

export interface FastOptions {
  /** Wait for a machine-wide slot before each test. Default: true (false with Lightpanda). */
  queue?: boolean;
  /** Connect Chromium workers to the shared browser server. Default: true. */
  shared?: boolean;
  /** Browser engine. Default: 'chromium'. */
  engine?: 'chromium' | 'lightpanda';
}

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

export interface BrokerStatus {
  pid: number; slots: number; active: number; queued: number; holds: number;
  served: number; maxWaitMs: number; waiting: string[]; browsers: string[];
}
export function ensureBroker(): Promise<BrokerStatus>;
export function status(): Promise<BrokerStatus>;
export function stop(): Promise<unknown>;
/** Waits for a slot; resolves to a function that releases it. */
export function acquireSlot(who?: string): Promise<() => void>;
