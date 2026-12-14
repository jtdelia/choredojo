import { describe, expect, it } from 'vitest';
import {
  classifyHabitWeekDate,
  getMondaySundayWeek,
  HABIT_NAME_MAX_LENGTH,
  makeHabitCheckId,
  MAX_HABITS_PER_KID,
  validateHabitInput,
  validateKidHabitIds
} from './habits';
import { parseLocalDay } from './local-day';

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

  it('builds deterministic habit check IDs and validates inputs', () => {
    expect(makeHabitCheckId('kid-1', 'make-bed', parseLocalDay('2026-06-15'))).toBe(
      'kid-1_make-bed_2026-06-15'
    );
    expect(() => makeHabitCheckId('  ', 'make-bed', parseLocalDay('2026-06-15'))).toThrow(
      RangeError
    );
    expect(() => makeHabitCheckId('kid-1', '', parseLocalDay('2026-06-15'))).toThrow(RangeError);
    expect(() => makeHabitCheckId('kid-1', 'make-bed', '2026-02-30' as never)).toThrow(RangeError);
  });

  it('computes the Monday–Sunday week and classifies past, today, and future days', () => {
    // Wednesday 2026-06-17 -> Mon 2026-06-15 .. Sun 2026-06-21
    const midweek = getMondaySundayWeek(parseLocalDay('2026-06-17'));
    expect(midweek).toHaveLength(7);
    expect(midweek.map((d) => d.date)).toEqual([
      '2026-06-15',
      '2026-06-16',
      '2026-06-17',
      '2026-06-18',
      '2026-06-19',
      '2026-06-20',
      '2026-06-21'
    ]);
    expect(midweek.map((d) => d.shortLabel)).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun'
    ]);
    expect(midweek.map((d) => d.status)).toEqual([
      'past',
      'past',
      'today',
      'future',
      'future',
      'future',
      'future'
    ]);
    expect(midweek.map((d) => d.editable)).toEqual([true, true, true, false, false, false, false]);

    // Sunday 2026-06-21 -> Mon 2026-06-15 .. Sun 2026-06-21 (all editable, Sun is today)
    const sundayWeek = getMondaySundayWeek(parseLocalDay('2026-06-21'));
    expect(sundayWeek[0]).toMatchObject({ date: '2026-06-15', status: 'past', editable: true });
    expect(sundayWeek[6]).toMatchObject({ date: '2026-06-21', status: 'today', editable: true });

    // Monday 2026-06-15 -> only Mon is today & editable
    const mondayWeek = getMondaySundayWeek(parseLocalDay('2026-06-15'));
    expect(mondayWeek[0]).toMatchObject({ date: '2026-06-15', status: 'today', editable: true });
    expect(mondayWeek[1]).toMatchObject({ date: '2026-06-16', status: 'future', editable: false });

    // Year-crossing week: Wed 2025-01-01 -> Mon 2024-12-30 .. Sun 2025-01-05
    const yearCross = getMondaySundayWeek(parseLocalDay('2025-01-01'));
    expect(yearCross[0].date).toBe('2024-12-30');
    expect(yearCross[6].date).toBe('2025-01-05');
  });

  it('classifies whether a date is editable in the current Monday–Sunday week', () => {
    const today = parseLocalDay('2026-06-17'); // Wednesday

    expect(classifyHabitWeekDate(parseLocalDay('2026-06-15'), today)).toEqual({
      inCurrentWeek: true,
      status: 'past',
      editable: true,
      weekStart: '2026-06-15',
      weekEnd: '2026-06-21'
    });
    expect(classifyHabitWeekDate(parseLocalDay('2026-06-17'), today)).toEqual({
      inCurrentWeek: true,
      status: 'today',
      editable: true,
      weekStart: '2026-06-15',
      weekEnd: '2026-06-21'
    });
    expect(classifyHabitWeekDate(parseLocalDay('2026-06-18'), today)).toEqual({
      inCurrentWeek: true,
      status: 'future',
      editable: false,
      weekStart: '2026-06-15',
      weekEnd: '2026-06-21'
    });
    expect(classifyHabitWeekDate(parseLocalDay('2026-06-14'), today)).toEqual({
      inCurrentWeek: false,
      status: 'past',
      editable: false,
      weekStart: '2026-06-15',
      weekEnd: '2026-06-21'
    });
    expect(classifyHabitWeekDate(parseLocalDay('2026-06-22'), today)).toEqual({
      inCurrentWeek: false,
      status: 'future',
      editable: false,
      weekStart: '2026-06-15',
      weekEnd: '2026-06-21'
    });
  });
});
