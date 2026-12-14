import { describe, expect, it } from 'vitest';
import {
  computeGoalDepositCapCents,
  GOAL_NAME_MAX_LENGTH,
  GOAL_TARGET_MAX_CENTS,
  GOAL_TARGET_MIN_CENTS,
  validateGoalName,
  validateGoalTargetCents
} from './goals';

describe('domain/goals (Spec §3.6)', () => {
  it('validates and trims required goal names within bounds', () => {
    expect(validateGoalName('  Lego Starfighter  ')).toBe('Lego Starfighter');
    expect(validateGoalName('A'.repeat(GOAL_NAME_MAX_LENGTH))).toBe(
      'A'.repeat(GOAL_NAME_MAX_LENGTH)
    );

    expect(() => validateGoalName('')).toThrow(RangeError);
    expect(() => validateGoalName('   ')).toThrow(RangeError);
    expect(() => validateGoalName('A'.repeat(GOAL_NAME_MAX_LENGTH + 1))).toThrow(RangeError);
  });

  it('validates positive whole-cent USD goal targets within bounds', () => {
    expect(validateGoalTargetCents(GOAL_TARGET_MIN_CENTS)).toBe(1);
    expect(validateGoalTargetCents(2500)).toBe(2500);
    expect(validateGoalTargetCents(GOAL_TARGET_MAX_CENTS)).toBe(GOAL_TARGET_MAX_CENTS);

    expect(() => validateGoalTargetCents(0)).toThrow(RangeError);
    expect(() => validateGoalTargetCents(-100)).toThrow(RangeError);
    expect(() => validateGoalTargetCents(12.5)).toThrow(RangeError);
    expect(() => validateGoalTargetCents(Number.NaN)).toThrow(RangeError);
    expect(() => validateGoalTargetCents(GOAL_TARGET_MAX_CENTS + 1)).toThrow(RangeError);
  });

  it('caps goal deposits at min(Available, remaining to target) and never allows negative caps', () => {
    // Available (25c) < remaining (600c) -> cap at 25c
    expect(computeGoalDepositCapCents(25, 1000, 400)).toBe(25);
    // Remaining (200c) < Available (1000c) -> cap at 200c
    expect(computeGoalDepositCapCents(1000, 1000, 800)).toBe(200);
    // Zero or negative Available -> cap at 0c
    expect(computeGoalDepositCapCents(0, 1000, 400)).toBe(0);
    expect(computeGoalDepositCapCents(-300, 1000, 400)).toBe(0);
    // Already reached or over-funded goal -> cap at 0c
    expect(computeGoalDepositCapCents(500, 1000, 1000)).toBe(0);
    expect(computeGoalDepositCapCents(500, 1000, 1200)).toBe(0);

    expect(() => computeGoalDepositCapCents(12.5, 1000, 0)).toThrow(RangeError);
    expect(() => computeGoalDepositCapCents(100, 10.5, 0)).toThrow(RangeError);
    expect(() => computeGoalDepositCapCents(100, 1000, 0.5)).toThrow(RangeError);
  });
});
