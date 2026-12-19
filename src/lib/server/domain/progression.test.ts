import { describe, expect, it } from 'vitest';
import { cloneDefaultBeltLadder, DEFAULT_BELT_LADDER } from './belts';
import { parseLocalDay, type LocalDay } from './local-day';
import {
  computeBeltProgressInfo,
  computeKidProgression,
  computeWeeklyProgressSummary,
  isEarningLedgerEntry,
  makeBeltCelebrationId,
  recomputeDayRecordAfterHabitToggle
} from './progression';
import type { DayRecord } from './rollover';

function makeDay(
  date: string,
  opts: { due: number; done: number; missedCents?: number; items?: DayRecord['items'] }
): DayRecord {
  const localDay = parseLocalDay(date);
  return {
    id: `kid-1_${localDay}`,
    kidId: 'kid-1',
    date: localDay,
    items: opts.items ?? [],
    due: opts.due,
    done: opts.done,
    perfect: opts.due > 0 && opts.done === opts.due,
    missedCents: opts.missedCents ?? 0
  };
}

describe('domain/progression', () => {
  describe('makeBeltCelebrationId', () => {
    it('builds deterministic idempotent IDs for belt celebrations', () => {
      expect(makeBeltCelebrationId('kid-riley', 'yellow')).toBe('belt_kid-riley_yellow');
      expect(makeBeltCelebrationId('kid-riley', 'black')).toBe('belt_kid-riley_black');
    });

    it('rejects empty kidId', () => {
      expect(() => makeBeltCelebrationId('   ', 'yellow')).toThrow(RangeError);
    });
  });

  describe('computeKidProgression', () => {
    it('returns zeroed progression for an empty day history', () => {
      const result = computeKidProgression({
        dayRecords: [],
        currentBelt: 'white',
        beltLadder: DEFAULT_BELT_LADDER
      });

      expect(result).toMatchObject({
        perfectDays: 0,
        streak: { current: 0, best: 0 },
        belt: 'white',
        promoted: false,
        previousBelt: 'white'
      });
      expect(result.beltProgress).toEqual({
        belt: 'white',
        beltName: 'White',
        beltIndex: 0,
        perfectDays: 0,
        currentBeltMinDays: 0,
        nextBelt: 'yellow',
        nextBeltName: 'Yellow',
        nextBeltMinDays: 7,
        daysToNextBelt: 7,
        progressRatio: 0,
        progressPct: 0
      });
    });

    it('counts perfect days, current/best streaks, and treats due=0 nothing-due days as neutral', () => {
      // Hand-checked sequence (unsorted input to verify chronological sorting):
      // Mon 2026-06-01: perfect (streak 1, best 1, perfectDays 1)
      // Tue 2026-06-02: perfect (streak 2, best 2, perfectDays 2)
      // Wed 2026-06-03: perfect (streak 3, best 3, perfectDays 3)
      // Thu 2026-06-04: missed  (streak 0, best 3, perfectDays 3)
      // Fri 2026-06-05: perfect (streak 1, best 3, perfectDays 4)
      // Sat 2026-06-06: due=0   (neutral -> streak stays 1, best 3, perfectDays 4)
      // Sun 2026-06-07: due=0   (neutral -> streak stays 1, best 3, perfectDays 4)
      // Mon 2026-06-08: perfect (streak 2, best 3, perfectDays 5)
      // Tue 2026-06-09: perfect (streak 3, best 3, perfectDays 6)
      // Wed 2026-06-10: perfect (streak 4, best 4, perfectDays 7 -> Yellow belt!)
      // Thu 2026-06-11: due=0   (neutral trailing day -> streak stays 4, best 4, perfectDays 7)
      const records: DayRecord[] = [
        makeDay('2026-06-11', { due: 0, done: 0 }),
        makeDay('2026-06-03', { due: 2, done: 2 }),
        makeDay('2026-06-01', { due: 1, done: 1 }),
        makeDay('2026-06-06', { due: 0, done: 0 }),
        makeDay('2026-06-02', { due: 3, done: 3 }),
        makeDay('2026-06-07', { due: 0, done: 0 }),
        makeDay('2026-06-04', { due: 2, done: 1 }),
        makeDay('2026-06-05', { due: 2, done: 2 }),
        makeDay('2026-06-08', { due: 1, done: 1 }),
        makeDay('2026-06-10', { due: 2, done: 2 }),
        makeDay('2026-06-09', { due: 2, done: 2 })
      ];

      const result = computeKidProgression({
        dayRecords: records,
        currentBelt: 'white',
        beltLadder: DEFAULT_BELT_LADDER
      });

      expect(result.perfectDays).toBe(7);
      expect(result.streak).toEqual({ current: 4, best: 4 });
      expect(result.belt).toBe('yellow');
      expect(result.promoted).toBe(true);
      expect(result.previousBelt).toBe('white');
      expect(result.beltProgress).toEqual({
        belt: 'yellow',
        beltName: 'Yellow',
        beltIndex: 1,
        perfectDays: 7,
        currentBeltMinDays: 7,
        nextBelt: 'orange',
        nextBeltName: 'Orange',
        nextBeltMinDays: 20,
        daysToNextBelt: 13,
        progressRatio: 0,
        progressPct: 0
      });
    });

    it('resets current streak to 0 when the latest active day is missed while preserving best streak', () => {
      const records: DayRecord[] = [
        makeDay('2026-06-01', { due: 1, done: 1 }),
        makeDay('2026-06-02', { due: 1, done: 1 }),
        makeDay('2026-06-03', { due: 1, done: 1 }),
        makeDay('2026-06-04', { due: 2, done: 1 }),
        makeDay('2026-06-05', { due: 0, done: 0 })
      ];

      const result = computeKidProgression({
        dayRecords: records,
        currentBelt: 'white',
        beltLadder: DEFAULT_BELT_LADDER
      });

      expect(result.perfectDays).toBe(3);
      expect(result.streak).toEqual({ current: 0, best: 3 });
      expect(result.belt).toBe('white');
      expect(result.promoted).toBe(false);
    });

    it('never demotes an earned belt when thresholds are raised or perfect days drop, and promotes when thresholds are lowered', () => {
      const days = Array.from({ length: 10 }, (_, idx) =>
        makeDay(`2026-06-${String(idx + 1).padStart(2, '0')}`, { due: 1, done: 1 })
      );

      // Raised thresholds: Yellow requires 15 days, Orange 30 -> Kid already has Yellow -> stays Yellow
      const raisedLadder = cloneDefaultBeltLadder();
      raisedLadder[1].minPerfectDays = 15;
      raisedLadder[2].minPerfectDays = 30;

      const raised = computeKidProgression({
        dayRecords: days,
        currentBelt: 'yellow',
        beltLadder: raisedLadder
      });
      expect(raised.perfectDays).toBe(10);
      expect(raised.belt).toBe('yellow');
      expect(raised.promoted).toBe(false);
      expect(raised.beltProgress.daysToNextBelt).toBe(20);
      expect(raised.beltProgress.progressRatio).toBe(0);
      expect(raised.beltProgress.progressPct).toBe(0);

      // Lowered thresholds: Yellow 4, Orange 10 -> Kid promotes Yellow -> Orange
      const loweredLadder = cloneDefaultBeltLadder();
      loweredLadder[1].minPerfectDays = 4;
      loweredLadder[2].minPerfectDays = 10;

      const lowered = computeKidProgression({
        dayRecords: days,
        currentBelt: 'yellow',
        beltLadder: loweredLadder
      });
      expect(lowered.belt).toBe('orange');
      expect(lowered.promoted).toBe(true);
      expect(lowered.previousBelt).toBe('yellow');
    });

    it('handles top Black belt progress cleanly', () => {
      const progress = computeBeltProgressInfo('black', 235, DEFAULT_BELT_LADDER);
      expect(progress).toEqual({
        belt: 'black',
        beltName: 'Black',
        beltIndex: 7,
        perfectDays: 235,
        currentBeltMinDays: 200,
        nextBelt: null,
        nextBeltName: null,
        nextBeltMinDays: null,
        daysToNextBelt: 0,
        progressRatio: 1,
        progressPct: 100
      });
    });
  });

  describe('recomputeDayRecordAfterHabitToggle', () => {
    it('flips an existing habit item from missed to done and turns the day perfect without altering missedCents', () => {
      const record = makeDay('2026-06-15', {
        due: 2,
        done: 1,
        missedCents: 0,
        items: [
          { source: 'chore', id: 'c1', name: 'Dishes', outcome: 'done', rewardCents: 100 },
          { source: 'habit', id: 'h1', name: 'Make bed', outcome: 'missed' }
        ]
      });

      const updated = recomputeDayRecordAfterHabitToggle(record, {
        habitId: 'h1',
        habitName: 'Make bed',
        checked: true
      });

      expect(updated).not.toBeNull();
      expect(updated).toMatchObject({
        due: 2,
        done: 2,
        perfect: true,
        missedCents: 0
      });
      expect(updated?.items[1].outcome).toBe('done');
    });

    it('flips an existing habit item from done to missed and breaks perfection while preserving chore missedCents', () => {
      const record = makeDay('2026-06-15', {
        due: 3,
        done: 2,
        missedCents: 75,
        items: [
          { source: 'chore', id: 'c1', name: 'Dishes', outcome: 'done', rewardCents: 100 },
          { source: 'chore', id: 'c2', name: 'Trash', outcome: 'missed', rewardCents: 75 },
          { source: 'habit', id: 'h1', name: 'Make bed', outcome: 'done' },
          {
            source: 'chore',
            id: 'c3',
            name: 'Race chore',
            outcome: 'taken_by_sibling',
            rewardCents: 50
          }
        ]
      });

      const updated = recomputeDayRecordAfterHabitToggle(record, {
        habitId: 'h1',
        habitName: 'Make bed',
        checked: false
      });

      expect(updated).toMatchObject({
        due: 3,
        done: 1,
        perfect: false,
        missedCents: 75
      });
      expect(updated?.items[2].outcome).toBe('missed');
    });

    it('does not insert a habit absent from the frozen day record and cannot manufacture a Perfect day on a nothing-due day', () => {
      const nothingDueDay = makeDay('2026-06-15', {
        due: 0,
        done: 0,
        items: []
      });

      expect(
        recomputeDayRecordAfterHabitToggle(nothingDueDay, {
          habitId: 'h-new',
          habitName: 'Read',
          checked: true
        })
      ).toBeNull();

      const choreOnlyDay = makeDay('2026-06-16', {
        due: 1,
        done: 1,
        items: [{ source: 'chore', id: 'c1', name: 'Dishes', outcome: 'done', rewardCents: 100 }]
      });

      expect(
        recomputeDayRecordAfterHabitToggle(choreOnlyDay, {
          habitId: 'h-new',
          habitName: 'Read',
          checked: false
        })
      ).toBeNull();

      expect(
        recomputeDayRecordAfterHabitToggle(choreOnlyDay, {
          habitId: 'h-new',
          habitName: 'Read',
          checked: true
        })
      ).toBeNull();
    });
  });

  describe('computeWeeklyProgressSummary', () => {
    it('buckets positive earning ledger entries across the current Monday–Sunday week in Family timezone and sums weekly missedCents', () => {
      // Today is Thursday 2026-06-18 in America/Los_Angeles (PDT = UTC-7)
      // Current Monday–Sunday week: 2026-06-15 (Mon) .. 2026-06-21 (Sun)
      const today: LocalDay = parseLocalDay('2026-06-18');
      const timezone = 'America/Los_Angeles';

      const summary = computeWeeklyProgressSummary({
        today,
        timezone,
        ledgerEntries: [
          // Sunday before week (2026-06-14 23:30 PDT = 2026-06-15T06:30:00Z) -> EXCLUDED!
          { kind: 'chore_reward', amountCents: 500, at: '2026-06-15T06:30:00.000Z' },
          // Monday 2026-06-15 00:30 PDT (2026-06-15T07:30:00Z) -> Mon +$1.00
          { kind: 'chore_reward', amountCents: 100, at: '2026-06-15T07:30:00.000Z' },
          // Monday 2026-06-15 18:00 PDT -> Mon +$2.50 (approved did-request)
          { kind: 'request_reward', amountCents: 250, at: '2026-06-16T01:00:00.000Z' },
          // Tuesday 2026-06-16 -> Allowance +$5.00
          { kind: 'allowance', amountCents: 500, at: '2026-06-16T15:00:00.000Z' },
          // Non-earning entries on Wednesday -> EXCLUDED from earnings
          { kind: 'cashout', amountCents: -300, at: '2026-06-17T18:00:00.000Z' },
          { kind: 'vault_deposit', amountCents: 60, at: '2026-06-17T18:00:00.000Z' },
          { kind: 'vault_release', amountCents: 100, at: '2026-06-17T18:05:00.000Z' },
          { kind: 'goal_deposit', amountCents: 100, at: '2026-06-17T18:10:00.000Z' },
          { kind: 'penalty', amountCents: -50, at: '2026-06-17T19:00:00.000Z' },
          { kind: 'parent_adjustment', amountCents: -25, at: '2026-06-17T19:05:00.000Z' },
          // Thursday 2026-06-18 (today) -> chore_reward +$0.75 + positive parent credit +$0.25
          { kind: 'chore_reward', amountCents: 75, at: '2026-06-18T18:00:00.000Z' },
          { kind: 'parent_adjustment', amountCents: 25, at: '2026-06-18T19:00:00.000Z' }
        ],
        dayRecords: [
          // Previous week Sunday -> EXCLUDED
          makeDay('2026-06-14', { due: 1, done: 0, missedCents: 999 }),
          // Monday: perfect
          makeDay('2026-06-15', { due: 2, done: 2, missedCents: 0 }),
          // Tuesday: missed $0.50
          makeDay('2026-06-16', { due: 2, done: 1, missedCents: 50 }),
          // Wednesday: missed $1.25
          makeDay('2026-06-17', { due: 3, done: 1, missedCents: 125 })
        ]
      });

      expect(summary.weekStart).toBe('2026-06-15');
      expect(summary.weekEnd).toBe('2026-06-21');
      expect(summary.totalEarnedCents).toBe(950);
      expect(summary.maxDayEarnedCents).toBe(500);
      expect(summary.missedCents).toBe(175);
      expect(summary.days).toHaveLength(7);
      expect(
        summary.days.map((d) => ({
          date: d.date,
          shortLabel: d.shortLabel,
          status: d.status,
          earnedCents: d.earnedCents,
          missedCents: d.missedCents,
          perfect: d.perfect
        }))
      ).toEqual([
        {
          date: '2026-06-15',
          shortLabel: 'Mon',
          status: 'past',
          earnedCents: 350,
          missedCents: 0,
          perfect: true
        },
        {
          date: '2026-06-16',
          shortLabel: 'Tue',
          status: 'past',
          earnedCents: 500,
          missedCents: 50,
          perfect: false
        },
        {
          date: '2026-06-17',
          shortLabel: 'Wed',
          status: 'past',
          earnedCents: 0,
          missedCents: 125,
          perfect: false
        },
        {
          date: '2026-06-18',
          shortLabel: 'Thu',
          status: 'today',
          earnedCents: 100,
          missedCents: 0,
          perfect: null
        },
        {
          date: '2026-06-19',
          shortLabel: 'Fri',
          status: 'future',
          earnedCents: 0,
          missedCents: 0,
          perfect: null
        },
        {
          date: '2026-06-20',
          shortLabel: 'Sat',
          status: 'future',
          earnedCents: 0,
          missedCents: 0,
          perfect: null
        },
        {
          date: '2026-06-21',
          shortLabel: 'Sun',
          status: 'future',
          earnedCents: 0,
          missedCents: 0,
          perfect: null
        }
      ]);
    });

    it('classifies earning ledger entries exhaustively', () => {
      expect(isEarningLedgerEntry({ kind: 'chore_reward', amountCents: 50 })).toBe(true);
      expect(isEarningLedgerEntry({ kind: 'request_reward', amountCents: 100 })).toBe(true);
      expect(isEarningLedgerEntry({ kind: 'allowance', amountCents: 500 })).toBe(true);
      expect(isEarningLedgerEntry({ kind: 'parent_adjustment', amountCents: 50 })).toBe(true);
      expect(isEarningLedgerEntry({ kind: 'parent_adjustment', amountCents: -50 })).toBe(false);
      expect(isEarningLedgerEntry({ kind: 'cashout', amountCents: -100 })).toBe(false);
      expect(isEarningLedgerEntry({ kind: 'penalty', amountCents: -50 })).toBe(false);
      expect(isEarningLedgerEntry({ kind: 'vault_release', amountCents: 100 })).toBe(false);
      expect(isEarningLedgerEntry({ kind: 'goal_deposit', amountCents: 100 })).toBe(false);
    });
  });
});
