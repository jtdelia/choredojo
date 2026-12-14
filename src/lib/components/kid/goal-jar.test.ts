import { describe, expect, it } from 'vitest';
import { computeGoalJarProgress } from './goal-jar';

describe('computeGoalJarProgress', () => {
  it('returns 0% fill when balance is zero', () => {
    expect(computeGoalJarProgress(0, 1000)).toEqual({
      fillPct: 0,
      percent: 0,
      remainingCents: 1000,
      reached: false
    });
  });

  it('computes exact percentage and rounded integer progress for partial savings', () => {
    expect(computeGoalJarProgress(400, 1000)).toEqual({
      fillPct: 40,
      percent: 40,
      remainingCents: 600,
      reached: false
    });

    expect(computeGoalJarProgress(100, 300)).toEqual({
      fillPct: 33.33,
      percent: 33,
      remainingCents: 200,
      reached: false
    });

    expect(computeGoalJarProgress(250, 300)).toEqual({
      fillPct: 83.33,
      percent: 83,
      remainingCents: 50,
      reached: false
    });
  });

  it('marks goal as reached and caps fill at 100% when balance meets or exceeds target', () => {
    expect(computeGoalJarProgress(1000, 1000)).toEqual({
      fillPct: 100,
      percent: 100,
      remainingCents: 0,
      reached: true
    });

    expect(computeGoalJarProgress(1500, 1000)).toEqual({
      fillPct: 100,
      percent: 100,
      remainingCents: 0,
      reached: true
    });
  });

  it('clamps negative balances, non-positive targets, and non-finite inputs safely', () => {
    expect(computeGoalJarProgress(-250, 1000)).toEqual({
      fillPct: 0,
      percent: 0,
      remainingCents: 1000,
      reached: false
    });

    expect(computeGoalJarProgress(500, 0)).toEqual({
      fillPct: 0,
      percent: 0,
      remainingCents: 0,
      reached: false
    });

    expect(computeGoalJarProgress(500, -100)).toEqual({
      fillPct: 0,
      percent: 0,
      remainingCents: 0,
      reached: false
    });

    expect(computeGoalJarProgress(Number.NaN, 1000)).toEqual({
      fillPct: 0,
      percent: 0,
      remainingCents: 1000,
      reached: false
    });

    expect(computeGoalJarProgress(500, Number.POSITIVE_INFINITY)).toEqual({
      fillPct: 0,
      percent: 0,
      remainingCents: 0,
      reached: false
    });
  });
});
