import { describe, expect, it } from 'vitest';
import {
  assertValidPin,
  getPinLockoutStatus,
  INITIAL_PIN_LOCKOUT_STATE,
  isValidPin,
  PIN_LOCKOUT_FIVE_MIN_MS,
  PIN_LOCKOUT_ONE_HOUR_MS,
  PIN_MAX_LENGTH,
  PIN_MIN_LENGTH,
  recordFailedPinAttempt,
  resetPinLockout,
  type PinLockoutState
} from './pin';

describe('PIN validation', () => {
  it('accepts 4 to 8 ASCII numeric digits', () => {
    expect(PIN_MIN_LENGTH).toBe(4);
    expect(PIN_MAX_LENGTH).toBe(8);

    expect(isValidPin('0000')).toBe(true);
    expect(isValidPin('1234')).toBe(true);
    expect(isValidPin('123456')).toBe(true);
    expect(isValidPin('98765432')).toBe(true);

    expect(() => assertValidPin('1234')).not.toThrow();
    expect(() => assertValidPin('00000000')).not.toThrow();
  });

  it('rejects PINs shorter than 4 digits, longer than 8 digits, or containing non-digits', () => {
    for (const bad of [
      '',
      '123',
      '123456789',
      '12a4',
      '12 34',
      ' 1234',
      '1234 ',
      '-1234',
      '١٢٣٤'
    ]) {
      expect(isValidPin(bad)).toBe(false);
      expect(() => assertValidPin(bad)).toThrow(RangeError);
    }
  });
});

describe('PIN escalating lockout policy', () => {
  it('does not lock for 1 through 4 wrong attempts', () => {
    const start = new Date('2026-06-15T12:00:00.000Z');
    let state: PinLockoutState = { ...INITIAL_PIN_LOCKOUT_STATE };

    for (let attempt = 1; attempt <= 4; attempt++) {
      state = recordFailedPinAttempt(state, start);
      expect(state).toEqual({
        pinFails: attempt,
        pinLockedUntil: null,
        pinLockedPermanent: false
      });
      expect(getPinLockoutStatus(state, start)).toEqual({
        locked: false,
        attempts: attempt
      });
    }
  });

  it('locks for 5 minutes on the 5th wrong attempt and unlocks once 5 minutes pass', () => {
    const t0 = new Date('2026-06-15T12:00:00.000Z');
    const state: PinLockoutState = {
      pinFails: 4,
      pinLockedUntil: null,
      pinLockedPermanent: false
    };

    const locked = recordFailedPinAttempt(state, t0);
    expect(locked).toEqual({
      pinFails: 5,
      pinLockedUntil: '2026-06-15T12:05:00.000Z',
      pinLockedPermanent: false
    });

    expect(getPinLockoutStatus(locked, t0)).toEqual({
      locked: true,
      reason: 'temporary',
      attempts: 5,
      lockedUntil: '2026-06-15T12:05:00.000Z',
      remainingMs: PIN_LOCKOUT_FIVE_MIN_MS
    });

    // 1 ms before expiry: still locked
    expect(getPinLockoutStatus(locked, new Date('2026-06-15T12:04:59.999Z'))).toEqual({
      locked: true,
      reason: 'temporary',
      attempts: 5,
      lockedUntil: '2026-06-15T12:05:00.000Z',
      remainingMs: 1
    });

    // Exactly at expiry: unlocked
    expect(getPinLockoutStatus(locked, new Date('2026-06-15T12:05:00.000Z'))).toEqual({
      locked: false,
      attempts: 5
    });
  });

  it('locks for 1 hour on the 10th wrong attempt', () => {
    const t1 = new Date('2026-06-15T12:10:00.000Z');
    let state: PinLockoutState = {
      pinFails: 5,
      pinLockedUntil: '2026-06-15T12:05:00.000Z',
      pinLockedPermanent: false
    };

    // Attempts 6..9 increment without triggering a new temporary lock
    for (let attempt = 6; attempt <= 9; attempt++) {
      state = recordFailedPinAttempt(state, t1);
      expect(state.pinFails).toBe(attempt);
      expect(state.pinLockedUntil).toBeNull();
      expect(state.pinLockedPermanent).toBe(false);
    }

    // Attempt 10 locks for 1 hour
    state = recordFailedPinAttempt(state, t1);
    expect(state).toEqual({
      pinFails: 10,
      pinLockedUntil: '2026-06-15T13:10:00.000Z',
      pinLockedPermanent: false
    });
    expect(getPinLockoutStatus(state, t1)).toEqual({
      locked: true,
      reason: 'temporary',
      attempts: 10,
      lockedUntil: '2026-06-15T13:10:00.000Z',
      remainingMs: PIN_LOCKOUT_ONE_HOUR_MS
    });
  });

  it('locks permanently until a Parent resets the PIN on the 15th wrong attempt', () => {
    const t2 = new Date('2026-06-15T14:00:00.000Z');
    const state: PinLockoutState = {
      pinFails: 14,
      pinLockedUntil: null,
      pinLockedPermanent: false
    };

    const locked = recordFailedPinAttempt(state, t2);
    expect(locked).toEqual({
      pinFails: 15,
      pinLockedUntil: null,
      pinLockedPermanent: true
    });

    // Remains permanently locked even years later
    expect(getPinLockoutStatus(locked, new Date('2030-01-01T00:00:00.000Z'))).toEqual({
      locked: true,
      reason: 'permanent',
      attempts: 15
    });
  });

  it('resets lockout state cleanly on successful verification or Parent PIN reset', () => {
    expect(resetPinLockout()).toEqual({
      pinFails: 0,
      pinLockedUntil: null,
      pinLockedPermanent: false
    });
  });
});
