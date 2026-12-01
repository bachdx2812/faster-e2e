import { test as base, expect } from '@playwright/test';
import { fast } from '../../src/index.js';
const mode = process.env.FAST || 'off';
export const test = mode === 'off' ? base : fast(base, { shared: mode === 'shared' });
export { expect };
