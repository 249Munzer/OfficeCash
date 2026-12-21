import { describe, it, expect, beforeEach } from 'vitest';
import {
  lockRemainingMs,
  recordFailure,
  recordSuccess,
  resetThrottle,
  MAX_FREE_ATTEMPTS,
  BASE_LOCK_MS,
  MAX_LOCK_MS,
} from './loginThrottle';

describe('loginThrottle', () => {
  beforeEach(() => resetThrottle());

  it('allows the first attempts without locking', () => {
    const now = 1_000_000;
    for (let i = 1; i < MAX_FREE_ATTEMPTS; i++) expect(recordFailure('admin', now)).toBe(0);
    expect(lockRemainingMs('admin', now)).toBe(0);
  });

  it('locks after the free attempts and doubles the lock on each extra failure', () => {
    const now = 1_000_000;
    for (let i = 1; i < MAX_FREE_ATTEMPTS; i++) recordFailure('admin', now);
    expect(recordFailure('admin', now)).toBe(BASE_LOCK_MS);
    expect(lockRemainingMs('admin', now + 1000)).toBe(BASE_LOCK_MS - 1000);
    expect(recordFailure('admin', now)).toBe(BASE_LOCK_MS * 2);
  });

  it('caps the lock duration', () => {
    const now = 1_000_000;
    let last = 0;
    for (let i = 0; i < 30; i++) last = recordFailure('emp:1', now);
    expect(last).toBe(MAX_LOCK_MS);
  });

  it('clears the counter on success and keeps keys independent', () => {
    const now = 1_000_000;
    for (let i = 0; i < MAX_FREE_ATTEMPTS; i++) recordFailure('emp:1', now);
    expect(lockRemainingMs('emp:2', now)).toBe(0);
    recordSuccess('emp:1');
    expect(lockRemainingMs('emp:1', now)).toBe(0);
  });
});
