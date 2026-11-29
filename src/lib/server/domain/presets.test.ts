import { describe, expect, it } from 'vitest';
import {
  getStarterChorePreset,
  getStarterHabitPreset,
  STARTER_CHORE_PRESETS,
  STARTER_HABIT_PRESETS
} from './presets';

describe('starter habit presets (Spec section 3.7)', () => {
  it('provides the exact 8 starter habits from Spec section 3.7', () => {
    expect(STARTER_HABIT_PRESETS).toHaveLength(8);

    const names = STARTER_HABIT_PRESETS.map((h) => h.name);
    expect(names).toEqual([
      'Make bed',
      'Tidy room',
      'Feed pet',
      'Homework or reading',
      'Set or clear table',
      'Put away laundry',
      'Take out trash',
      'Load or empty dishwasher'
    ]);

    const ids = new Set(STARTER_HABIT_PRESETS.map((h) => h.id));
    expect(ids.size).toBe(8);
    for (const habit of STARTER_HABIT_PRESETS) {
      expect(habit.icon.trim().length).toBeGreaterThan(0);
      expect(getStarterHabitPreset(habit.id)).toEqual(habit);
    }
    expect(getStarterHabitPreset('nonexistent')).toBeUndefined();
  });
});

describe('starter chore presets (Spec section 3.1)', () => {
  it('provides curated starter chores with valid rewards, schedules, and lookup', () => {
    expect(STARTER_CHORE_PRESETS.length).toBeGreaterThanOrEqual(6);

    const ids = new Set<string>();
    for (const chore of STARTER_CHORE_PRESETS) {
      expect(ids.has(chore.id)).toBe(false);
      ids.add(chore.id);

      expect(chore.name.trim().length).toBeGreaterThan(0);
      expect(chore.name.length).toBeLessThanOrEqual(60);
      expect(chore.icon.trim().length).toBeGreaterThan(0);
      expect(Number.isSafeInteger(chore.rewardCents)).toBe(true);
      expect(chore.rewardCents).toBeGreaterThanOrEqual(1);
      expect(chore.rewardCents).toBeLessThanOrEqual(10000);
      expect(['daily', 'weekdays', 'weekends', 'custom']).toContain(chore.repeat);
      expect(['each', 'race']).toContain(chore.mode);
      expect(getStarterChorePreset(chore.id)).toEqual(chore);
    }

    expect(getStarterChorePreset('nonexistent')).toBeUndefined();
  });
});
