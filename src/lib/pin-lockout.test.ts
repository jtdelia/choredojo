import { describe, expect, it } from 'vitest';
import {
  formatLockoutMinutes,
  formatPinLockoutMessage,
  getLivePinLockoutRemainingMs,
  isPinLockoutActiveAt
} from './pin-lockout';

describe('pin-lockout formatting and expiry helpers', () => {
  it('rounds remaining milliseconds up to at least 1 minute', () => {
    expect(formatLockoutMinutes(1)).toBe(1);
    expect(formatLockoutMinutes(59_999)).toBe(1);
    expect(formatLockoutMinutes(60_000)).toBe(1);
    expect(formatLockoutMinutes(60_001)).toBe(2);
    expect(formatLockoutMinutes(5 * 60_000)).toBe(5);
    expect(formatLockoutMinutes(60 * 60_000)).toBe(60);
  });

  it('formats singular and plural temporary lockout messages and permanent lockout messages', () => {
    expect(
      formatPinLockoutMessage({
        locked: true,
        reason: 'temporary',
        attempts: 5,
        lockedUntil: '2026-06-15T18:01:00.000Z',
        remainingMs: 30_000
      })
    ).toBe('Too many wrong PIN attempts. Try again in 1 minute.');

    expect(
      formatPinLockoutMessage(
        {
          locked: true,
          reason: 'temporary',
          attempts: 5,
          lockedUntil: '2026-06-15T18:05:00.000Z',
          remainingMs: 5 * 60_000
        },
        3 * 60_000
      )
    ).toBe('Too many wrong PIN attempts. Try again in 3 minutes.');

    expect(
      formatPinLockoutMessage({
        locked: true,
        reason: 'permanent',
        attempts: 15
      })
    ).toBe(
      'This profile is locked after too many wrong PIN attempts. Ask a parent to reset the PIN in Family settings.'
    );
  });

  it('computes live remaining time and automatically marks temporary lockouts inactive after lockedUntil', () => {
    const lockedUntil = '2026-06-15T18:05:00.000Z';
    const lockedUntilMs = Date.parse(lockedUntil);
    const temporaryLock = {
      locked: true as const,
      reason: 'temporary' as const,
      attempts: 5,
      lockedUntil,
      remainingMs: 5 * 60_000
    };

    expect(getLivePinLockoutRemainingMs(temporaryLock, lockedUntilMs - 45_000)).toBe(45_000);
    expect(isPinLockoutActiveAt(temporaryLock, lockedUntilMs - 1)).toBe(true);
    expect(getLivePinLockoutRemainingMs(temporaryLock, lockedUntilMs)).toBe(0);
    expect(isPinLockoutActiveAt(temporaryLock, lockedUntilMs)).toBe(false);
    expect(isPinLockoutActiveAt(temporaryLock, lockedUntilMs + 10_000)).toBe(false);

    expect(
      isPinLockoutActiveAt({ locked: true, reason: 'permanent', attempts: 15 }, lockedUntilMs)
    ).toBe(true);
    expect(isPinLockoutActiveAt({ locked: false, attempts: 2 }, lockedUntilMs)).toBe(false);
    expect(isPinLockoutActiveAt(null, lockedUntilMs)).toBe(false);
  });
});
