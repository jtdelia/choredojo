import { describe, expect, it } from 'vitest';
import {
  HABIT_NAME_MAX_LENGTH,
  MAX_HABITS_PER_KID,
  validateHabitInput,
  validateKidHabitIds
} from './habits';

describe('domain/habits', () => {
  it('exposes the 6-habit per-kid cap and 60-character name limit', () => {
    expect(MAX_HABITS_PER_KID).toBe(6);
    expect(HABIT_NAME_MAX_LENGTH).toBe(60);
  });

  it('validates and normalizes a habit name and curated or emoji icon', () => {
    expect(validateHabitInput({ name: '  Brush teeth  ', icon: ' toothbrush ' })).toEqual({
      name: 'Brush teeth',
      icon: 'toothbrush'
    });
    expect(validateHabitInput({ name: 'Practice piano', icon: '🎹' })).toEqual({
      name: 'Practice piano',
      icon: '🎹'
    });
  });

  it('rejects blank, overlong, or invalid-icon habit inputs', () => {
    expect(() => validateHabitInput({ name: '   ', icon: 'bed' })).toThrow(RangeError);
    expect(() =>
      validateHabitInput({ name: 'x'.repeat(HABIT_NAME_MAX_LENGTH + 1), icon: 'bed' })
    ).toThrow(RangeError);
    expect(() => validateHabitInput({ name: 'Make bed', icon: 'not-a-valid-icon' })).toThrow(
      RangeError
    );
    expect(() => validateHabitInput({ name: 'Make bed', icon: '🛏️🧹' })).toThrow(RangeError);
  });

  it('validates, trims, and deduplicates up to 6 kid habit IDs in order', () => {
    expect(validateKidHabitIds([])).toEqual([]);
    expect(validateKidHabitIds([' h1 ', 'h2', 'h1', 'h3', 'h4', 'h5', 'h6'])).toEqual([
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6'
    ]);
  });

  it('rejects more than 6 unique habits or blank habit IDs', () => {
    expect(() => validateKidHabitIds(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7'])).toThrow(
      RangeError
    );
    expect(() => validateKidHabitIds(['h1', '   '])).toThrow(RangeError);
  });
});
