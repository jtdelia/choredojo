import { describe, expect, it } from 'vitest';
import {
  ALLOWANCE_MAX_CENTS,
  ALLOWANCE_MIN_POSITIVE_CENTS,
  isValidWeekday,
  validateAllowanceInput
} from './allowance';

describe('domain/allowance', () => {
  it('validates weekdays 0 (Sunday) through 6 (Saturday)', () => {
    for (let day = 0; day <= 6; day++) {
      expect(isValidWeekday(day)).toBe(true);
    }

    expect(isValidWeekday(-1)).toBe(false);
    expect(isValidWeekday(7)).toBe(false);
    expect(isValidWeekday(1.5)).toBe(false);
    expect(isValidWeekday(Number.NaN)).toBe(false);
    expect(isValidWeekday('5')).toBe(false);
    expect(isValidWeekday(null)).toBe(false);
    expect(isValidWeekday(undefined)).toBe(false);
  });

  it('normalizes Off allowance to cents: 0 with no payday property', () => {
    const offBare = validateAllowanceInput({ cents: 0 });
    expect(offBare).toEqual({ cents: 0 });
    expect('payday' in offBare).toBe(false);

    const offUndefined = validateAllowanceInput({ cents: 0, payday: undefined });
    expect(offUndefined).toEqual({ cents: 0 });
    expect('payday' in offUndefined).toBe(false);

    const offNull = validateAllowanceInput({ cents: 0, payday: null });
    expect(offNull).toEqual({ cents: 0 });
    expect('payday' in offNull).toBe(false);

    const offWithValidPayday = validateAllowanceInput({ cents: 0, payday: 5 });
    expect(offWithValidPayday).toEqual({ cents: 0 });
    expect('payday' in offWithValidPayday).toBe(false);
  });

  it('accepts positive integer cents within bounds paired with any Monday–Sunday weekday', () => {
    expect(validateAllowanceInput({ cents: ALLOWANCE_MIN_POSITIVE_CENTS, payday: 1 })).toEqual({
      cents: 1,
      payday: 1
    });
    expect(validateAllowanceInput({ cents: 500, payday: 5 })).toEqual({
      cents: 500,
      payday: 5
    });
    expect(validateAllowanceInput({ cents: ALLOWANCE_MAX_CENTS, payday: 0 })).toEqual({
      cents: ALLOWANCE_MAX_CENTS,
      payday: 0
    });
  });

  it('rejects negative, non-integer, non-finite, and excessive cents', () => {
    expect(() => validateAllowanceInput({ cents: -1, payday: 5 })).toThrow(RangeError);
    expect(() => validateAllowanceInput({ cents: -500, payday: 5 })).toThrow(RangeError);
    expect(() => validateAllowanceInput({ cents: 12.5, payday: 5 })).toThrow(RangeError);
    expect(() => validateAllowanceInput({ cents: Number.NaN, payday: 5 })).toThrow(RangeError);
    expect(() => validateAllowanceInput({ cents: Number.POSITIVE_INFINITY, payday: 5 })).toThrow(
      RangeError
    );
    expect(() => validateAllowanceInput({ cents: ALLOWANCE_MAX_CENTS + 1, payday: 5 })).toThrow(
      RangeError
    );
    expect(() => validateAllowanceInput({ cents: '500' as unknown as number, payday: 5 })).toThrow(
      RangeError
    );
  });

  it('rejects enabling allowance without a valid payday and rejects invalid weekday values', () => {
    expect(() => validateAllowanceInput({ cents: 500 })).toThrow(RangeError);
    expect(() => validateAllowanceInput({ cents: 500, payday: undefined })).toThrow(RangeError);
    expect(() => validateAllowanceInput({ cents: 500, payday: null })).toThrow(RangeError);

    expect(() => validateAllowanceInput({ cents: 500, payday: -1 as never })).toThrow(RangeError);
    expect(() => validateAllowanceInput({ cents: 500, payday: 7 as never })).toThrow(RangeError);
    expect(() => validateAllowanceInput({ cents: 500, payday: 2.5 as never })).toThrow(RangeError);
    expect(() => validateAllowanceInput({ cents: 500, payday: '5' as never })).toThrow(RangeError);
    expect(() => validateAllowanceInput({ cents: 0, payday: 7 as never })).toThrow(RangeError);
  });
});
