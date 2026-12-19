import { formatCents } from './money';
import type { Weekday } from './presets';

export const ALLOWANCE_MIN_POSITIVE_CENTS = 1;
export const ALLOWANCE_MAX_CENTS = 100_000;

export interface AllowanceInput {
  cents: number;
  payday?: Weekday | null;
}

export interface ValidatedAllowance {
  cents: number;
  payday?: Weekday;
}

export function isValidWeekday(value: unknown): value is Weekday {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6;
}

export function validateAllowanceInput(input: AllowanceInput): ValidatedAllowance {
  if (!input || typeof input !== 'object') {
    throw new RangeError('Allowance settings are required.');
  }

  const { cents, payday } = input;
  if (typeof cents !== 'number' || !Number.isSafeInteger(cents)) {
    throw new RangeError('Allowance amount must be a whole cent amount.');
  }
  if (cents < 0) {
    throw new RangeError('Allowance amount cannot be negative.');
  }
  if (cents > ALLOWANCE_MAX_CENTS) {
    throw new RangeError(`Allowance amount must be ${formatCents(ALLOWANCE_MAX_CENTS)} or less.`);
  }

  if (payday !== undefined && payday !== null && !isValidWeekday(payday)) {
    throw new RangeError('Payday must be a valid weekday (Sunday–Saturday).');
  }

  if (cents === 0) {
    return { cents: 0 };
  }

  if (payday === undefined || payday === null) {
    throw new RangeError('Choose a payday weekday when allowance is turned on.');
  }

  return { cents, payday };
}
