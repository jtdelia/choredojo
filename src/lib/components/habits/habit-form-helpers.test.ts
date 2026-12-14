import { describe, expect, it } from 'vitest';
import {
  HABIT_NAME_MAX_LENGTH,
  MAX_HABITS_PER_KID,
  parseHabitCreateFormData,
  parseKidHabitsFormData,
  toggleKidHabitSelection
} from './habit-form-helpers';

describe('habit-form-helpers', () => {
  it('parses and validates custom habit creation FormData', () => {
    const fd = new FormData();
    fd.set('name', '  Practice piano  ');
    fd.set('icon', '🎹');
    expect(parseHabitCreateFormData(fd)).toEqual({
      ok: true,
      input: { name: 'Practice piano', icon: '🎹' }
    });

    const blankName = new FormData();
    blankName.set('name', '   ');
    blankName.set('icon', 'bed');
    expect(parseHabitCreateFormData(blankName).ok).toBe(false);

    const tooLong = new FormData();
    tooLong.set('name', 'a'.repeat(HABIT_NAME_MAX_LENGTH + 1));
    tooLong.set('icon', 'bed');
    expect(parseHabitCreateFormData(tooLong).ok).toBe(false);

    const badIcon = new FormData();
    badIcon.set('name', 'Read book');
    badIcon.set('icon', 'invalid-icon');
    expect(parseHabitCreateFormData(badIcon).ok).toBe(false);
  });

  it('parses per-kid habit picker FormData and enforces the 6-habit cap', () => {
    const okFd = new FormData();
    okFd.set('kidId', 'kid-1');
    for (let i = 1; i <= MAX_HABITS_PER_KID; i += 1) {
      okFd.append('habitIds', `h${i}`);
    }
    expect(parseKidHabitsFormData(okFd)).toEqual({
      ok: true,
      input: { kidId: 'kid-1', habitIds: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] }
    });

    const tooManyFd = new FormData();
    tooManyFd.set('kidId', 'kid-1');
    for (let i = 1; i <= MAX_HABITS_PER_KID + 1; i += 1) {
      tooManyFd.append('habitIds', `h${i}`);
    }
    expect(parseKidHabitsFormData(tooManyFd)).toMatchObject({ ok: false });

    const missingKid = new FormData();
    missingKid.append('habitIds', 'h1');
    expect(parseKidHabitsFormData(missingKid)).toMatchObject({ ok: false });
  });

  it('enforces max 6 on client selection toggle while allowing unchecking', () => {
    const six = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
    const blocked = toggleKidHabitSelection(six, 'h7');
    expect(blocked.limitReached).toBe(true);
    expect(blocked.habitIds).toEqual(six);

    const unchecked = toggleKidHabitSelection(six, 'h3');
    expect(unchecked.limitReached).toBe(false);
    expect(unchecked.habitIds).toEqual(['h1', 'h2', 'h4', 'h5', 'h6']);

    const added = toggleKidHabitSelection(['h1'], 'h2');
    expect(added.limitReached).toBe(false);
    expect(added.habitIds).toEqual(['h1', 'h2']);
  });
});
