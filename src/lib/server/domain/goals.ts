import { assertCents, formatCents } from './money';

export const GOAL_NAME_MIN_LENGTH = 1;
export const GOAL_NAME_MAX_LENGTH = 60;
export const GOAL_TARGET_MIN_CENTS = 1;
export const GOAL_TARGET_MAX_CENTS = 1_000_000;

export function validateGoalName(name: string): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed.length < GOAL_NAME_MIN_LENGTH) {
    throw new RangeError('Goal name is required.');
  }
  if (trimmed.length > GOAL_NAME_MAX_LENGTH) {
    throw new RangeError(`Goal name must be ${GOAL_NAME_MAX_LENGTH} characters or fewer.`);
  }
  return trimmed;
}

export function validateGoalTargetCents(targetCents: number): number {
  if (typeof targetCents !== 'number' || !Number.isSafeInteger(targetCents)) {
    throw new RangeError('Goal target must be a whole number of cents.');
  }
  if (targetCents < GOAL_TARGET_MIN_CENTS) {
    throw new RangeError(`Goal target must be at least ${formatCents(GOAL_TARGET_MIN_CENTS)}.`);
  }
  if (targetCents > GOAL_TARGET_MAX_CENTS) {
    throw new RangeError(`Goal target must be ${formatCents(GOAL_TARGET_MAX_CENTS)} or less.`);
  }
  return targetCents;
}

export function computeGoalDepositCapCents(
  availableCents: number,
  targetCents: number,
  balanceCents: number
): number {
  assertCents(availableCents);
  assertCents(targetCents);
  assertCents(balanceCents);
  const remainingCents = Math.max(0, targetCents - balanceCents);
  return Math.max(0, Math.min(availableCents, remainingCents));
}
