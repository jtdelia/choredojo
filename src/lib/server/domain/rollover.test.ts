import { describe, expect, it } from 'vitest';
import { parseLocalDay, toLocalDay } from './local-day';
import {
  computeKidDayRecord,
  computeMissedOneTimePenalties,
  computePaydayAllowances,
  computePenaltyChargeCents,
  computeUnprocessedEndedDays,
  makeAllowanceLedgerId,
  makeDayRecordId,
  makeJobRunId,
  makePenaltyLedgerId,
  recomputeDayRecordAfterChoreMissed,
  type RolloverChoreInput,
  type RolloverCompletionInput,
  type RolloverHabitCheckInput,
  type RolloverHabitInput,
  type RolloverKidInput
} from './rollover';

describe('domain/rollover (Spec §§3.3, 3.6, 3.7, 3.8, 3.9, 5.1)', () => {
  describe('deterministic document & ledger IDs', () => {
    it('builds deterministic day record, job run, penalty, and allowance IDs', () => {
      const day = parseLocalDay('2026-06-15');
      expect(makeDayRecordId('kid-1', day)).toBe('kid-1_2026-06-15');
      expect(makeJobRunId('days', day)).toBe('days_2026-06-15');
      expect(makeJobRunId('penalties', day)).toBe('penalties_2026-06-15');
      expect(makeJobRunId('progression', day)).toBe('progression_2026-06-15');
      expect(makeJobRunId('allowance', day)).toBe('allowance_2026-06-15');
      expect(makePenaltyLedgerId('chore-9', 'kid-1', day)).toBe('penalty_chore-9_kid-1_2026-06-15');
      expect(makeAllowanceLedgerId('kid-1', day)).toBe('allowance_kid-1_2026-06-15');

      expect(() => makeDayRecordId('  ', day)).toThrow(RangeError);
      expect(() => makePenaltyLedgerId('', 'kid-1', day)).toThrow(RangeError);
      expect(() => makePenaltyLedgerId('chore-9', ' ', day)).toThrow(RangeError);
      expect(() => makeAllowanceLedgerId('', day)).toThrow(RangeError);
    });
  });

  describe('computeUnprocessedEndedDays', () => {
    it('returns empty on the initial family creation Local day when lastRolledOverDate is unset', () => {
      const timezone = 'America/Los_Angeles';
      // 2026-06-15 09:00 PDT
      const createdAt = '2026-06-15T16:00:00.000Z';
      const today = toLocalDay(new Date('2026-06-15T23:00:00.000Z'), timezone);

      expect(
        computeUnprocessedEndedDays({
          today,
          timezone,
          familyCreatedAt: createdAt
        })
      ).toEqual([]);
    });

    it('returns the ended creation day once local midnight passes, oldest first across multiple days', () => {
      const timezone = 'America/Los_Angeles';
      const createdAt = '2026-06-15T16:00:00.000Z';

      expect(
        computeUnprocessedEndedDays({
          today: parseLocalDay('2026-06-16'),
          timezone,
          familyCreatedAt: createdAt
        })
      ).toEqual(['2026-06-15']);

      expect(
        computeUnprocessedEndedDays({
          today: parseLocalDay('2026-06-19'),
          timezone,
          familyCreatedAt: createdAt
        })
      ).toEqual(['2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18']);
    });

    it('starts strictly after lastRolledOverDate and returns empty when already caught up', () => {
      expect(
        computeUnprocessedEndedDays({
          today: parseLocalDay('2026-06-19'),
          timezone: 'America/Los_Angeles',
          lastRolledOverDate: parseLocalDay('2026-06-16'),
          familyCreatedAt: '2026-06-10T16:00:00.000Z'
        })
      ).toEqual(['2026-06-17', '2026-06-18']);

      expect(
        computeUnprocessedEndedDays({
          today: parseLocalDay('2026-06-19'),
          timezone: 'America/Los_Angeles',
          lastRolledOverDate: parseLocalDay('2026-06-18'),
          familyCreatedAt: '2026-06-10T16:00:00.000Z'
        })
      ).toEqual([]);
    });

    it('handles backward timezone shift without repeating already-rolled-over days', () => {
      // Family rolled over 2026-06-18 in Asia/Tokyo, then switched to America/Los_Angeles where today is still 2026-06-18
      expect(
        computeUnprocessedEndedDays({
          today: parseLocalDay('2026-06-18'),
          timezone: 'America/Los_Angeles',
          lastRolledOverDate: parseLocalDay('2026-06-18')
        })
      ).toEqual([]);
      // Next day in LA (today = 2026-06-19, yesterday = 2026-06-18) STILL does not repeat 2026-06-18
      expect(
        computeUnprocessedEndedDays({
          today: parseLocalDay('2026-06-19'),
          timezone: 'America/Los_Angeles',
          lastRolledOverDate: parseLocalDay('2026-06-18')
        })
      ).toEqual([]);
      // Following day in LA (today = 2026-06-20) resumes with 2026-06-19
      expect(
        computeUnprocessedEndedDays({
          today: parseLocalDay('2026-06-20'),
          timezone: 'America/Los_Angeles',
          lastRolledOverDate: parseLocalDay('2026-06-18')
        })
      ).toEqual(['2026-06-19']);
    });

    it('handles DST spring-forward (23h) and fall-back (25h) calendar boundaries cleanly', () => {
      const tz = 'America/Los_Angeles';
      // Spring-forward: 2026-03-08 is a 23-hour day in America/Los_Angeles
      const mar8Start = toLocalDay(new Date('2026-03-08T08:00:00.000Z'), tz);
      const mar9Start = toLocalDay(new Date('2026-03-09T07:00:00.000Z'), tz);
      expect(mar8Start).toBe('2026-03-08');
      expect(mar9Start).toBe('2026-03-09');
      expect(
        computeUnprocessedEndedDays({
          today: mar9Start,
          timezone: tz,
          lastRolledOverDate: parseLocalDay('2026-03-07')
        })
      ).toEqual(['2026-03-08']);

      // Fall-back: 2026-11-01 is a 25-hour day; 24h after start it is STILL 2026-11-01 23:00 PST
      const nov1At24h = toLocalDay(new Date('2026-11-02T07:00:00.000Z'), tz);
      const nov2Start = toLocalDay(new Date('2026-11-02T08:00:00.000Z'), tz);
      expect(nov1At24h).toBe('2026-11-01');
      expect(nov2Start).toBe('2026-11-02');
      expect(
        computeUnprocessedEndedDays({
          today: nov1At24h,
          timezone: tz,
          lastRolledOverDate: parseLocalDay('2026-10-31')
        })
      ).toEqual([]);
      expect(
        computeUnprocessedEndedDays({
          today: nov2Start,
          timezone: tz,
          lastRolledOverDate: parseLocalDay('2026-10-31')
        })
      ).toEqual(['2026-11-01']);
    });

    it('returns empty safely when neither lastRolledOverDate nor familyCreatedAt is present', () => {
      expect(
        computeUnprocessedEndedDays({
          today: parseLocalDay('2026-06-15'),
          timezone: 'UTC'
        })
      ).toEqual([]);
    });
  });

  describe('computeKidDayRecord', () => {
    const day = parseLocalDay('2026-06-15'); // Monday
    const riley: RolloverKidInput = {
      id: 'kid-riley',
      name: 'Riley',
      habitIds: ['h-bed', 'h-read'],
      allowance: { cents: 500, payday: 5 },
      spendableCents: 200,
      allowNegative: false
    };
    const sam: RolloverKidInput = {
      id: 'kid-sam',
      name: 'Sam',
      habitIds: ['h-bed'],
      allowance: { cents: 0 },
      spendableCents: 100,
      allowNegative: true
    };
    const habits: RolloverHabitInput[] = [
      { id: 'h-bed', name: 'Make bed' },
      { id: 'h-read', name: 'Read 20 minutes' },
      { id: 'h-archived', name: 'Old habit', archivedAt: '2026-06-01T00:00:00.000Z' }
    ];

    it('counts pending and approved completions as done, excludes First-to-finish taken_by_sibling from due/missed, and computes missedCents and perfect flag', () => {
      const chores: RolloverChoreInput[] = [
        {
          id: 'c-dishes',
          name: 'Empty dishwasher',
          icon: 'dishes',
          rewardCents: 100,
          enabled: true,
          mode: 'each',
          kidIds: [riley.id, sam.id],
          repeat: 'daily',
          days: []
        },
        {
          id: 'c-dog',
          name: 'Feed dog',
          icon: 'pet',
          rewardCents: 75,
          enabled: true,
          mode: 'race',
          kidIds: [riley.id, sam.id],
          repeat: 'daily',
          days: []
        },
        {
          id: 'c-garage',
          name: 'Sweep garage',
          icon: 'broom',
          rewardCents: 200,
          enabled: true,
          mode: 'each',
          kidIds: [riley.id],
          repeat: 'once',
          days: [],
          onceOn: day,
          penaltyCents: 50
        }
      ];

      const completions: RolloverCompletionInput[] = [
        // Riley's dishwasher is STILL pending at midnight -> counts as done!
        {
          id: `c-dishes_${riley.id}_${day}`,
          choreId: 'c-dishes',
          kidId: riley.id,
          date: day,
          mode: 'each',
          status: 'pending',
          rewardCents: 100,
          submittedAt: '2026-06-15T20:00:00.000Z'
        },
        // Sam claimed the race chore and was approved -> taken_by_sibling for Riley!
        {
          id: `c-dog_race_${day}`,
          choreId: 'c-dog',
          kidId: sam.id,
          date: day,
          mode: 'race',
          status: 'approved',
          rewardCents: 75,
          submittedAt: '2026-06-15T18:00:00.000Z'
        },
        // Sam's dishwasher was sent back and never redone -> missed!
        {
          id: `c-dishes_${sam.id}_${day}`,
          choreId: 'c-dishes',
          kidId: sam.id,
          date: day,
          mode: 'each',
          status: 'sent_back',
          rewardCents: 100,
          submittedAt: '2026-06-15T17:00:00.000Z'
        }
      ];

      const habitChecks: RolloverHabitCheckInput[] = [
        { kidId: riley.id, habitId: 'h-bed', date: day },
        { kidId: riley.id, habitId: 'h-read', date: day },
        { kidId: sam.id, habitId: 'h-bed', date: day }
      ];

      const rileyRecord = computeKidDayRecord({
        kid: riley,
        date: day,
        chores,
        completions,
        habits,
        habitChecks
      });

      // Riley had: c-dishes (done), c-dog (taken_by_sibling, NOT due), c-garage (missed, $2.00), h-bed (done), h-read (done)
      expect(rileyRecord.id).toBe(`${riley.id}_${day}`);
      expect(rileyRecord.kidId).toBe(riley.id);
      expect(rileyRecord.date).toBe(day);
      expect(rileyRecord.due).toBe(4);
      expect(rileyRecord.done).toBe(3);
      expect(rileyRecord.perfect).toBe(false);
      expect(rileyRecord.missedCents).toBe(200);
      expect(rileyRecord.items).toEqual([
        {
          source: 'chore',
          id: 'c-dishes',
          name: 'Empty dishwasher',
          outcome: 'done',
          rewardCents: 100
        },
        {
          source: 'chore',
          id: 'c-dog',
          name: 'Feed dog',
          outcome: 'taken_by_sibling',
          rewardCents: 75
        },
        {
          source: 'chore',
          id: 'c-garage',
          name: 'Sweep garage',
          outcome: 'missed',
          rewardCents: 200,
          penaltyCents: 50
        },
        { source: 'habit', id: 'h-bed', name: 'Make bed', outcome: 'done' },
        { source: 'habit', id: 'h-read', name: 'Read 20 minutes', outcome: 'done' }
      ]);

      // Sam had: c-dishes (missed, $1.00), c-dog (done), h-bed (done)
      const samRecord = computeKidDayRecord({
        kid: sam,
        date: day,
        chores,
        completions,
        habits,
        habitChecks
      });
      expect(samRecord.due).toBe(3);
      expect(samRecord.done).toBe(2);
      expect(samRecord.perfect).toBe(false);
      expect(samRecord.missedCents).toBe(100);
    });

    it('marks perfect=true when due > 0 and done === due (even with taken_by_sibling), and perfect=false on nothing-due days', () => {
      const chores: RolloverChoreInput[] = [
        {
          id: 'c-race',
          name: 'Take out trash',
          icon: 'trash',
          rewardCents: 50,
          enabled: true,
          mode: 'race',
          kidIds: [riley.id, sam.id],
          repeat: 'daily',
          days: []
        }
      ];
      const completions: RolloverCompletionInput[] = [
        {
          id: `c-race_race_${day}`,
          choreId: 'c-race',
          kidId: sam.id,
          date: day,
          mode: 'race',
          status: 'pending',
          rewardCents: 50,
          submittedAt: '2026-06-15T22:00:00.000Z'
        }
      ];
      const habitChecks: RolloverHabitCheckInput[] = [
        { kidId: riley.id, habitId: 'h-bed', date: day },
        { kidId: riley.id, habitId: 'h-read', date: day }
      ];

      // Riley has 2 habits done and 1 race chore taken_by_sibling -> due=2, done=2, perfect=true
      const perfectRecord = computeKidDayRecord({
        kid: riley,
        date: day,
        chores,
        completions,
        habits,
        habitChecks
      });
      expect(perfectRecord.due).toBe(2);
      expect(perfectRecord.done).toBe(2);
      expect(perfectRecord.perfect).toBe(true);
      expect(perfectRecord.missedCents).toBe(0);

      // Kid with no due chores and no habits -> nothing-due day: due=0, done=0, perfect=false
      const nothingDueRecord = computeKidDayRecord({
        kid: { ...sam, habitIds: [] },
        date: day,
        chores: [],
        completions: [],
        habits,
        habitChecks: []
      });
      expect(nothingDueRecord.due).toBe(0);
      expect(nothingDueRecord.done).toBe(0);
      expect(nothingDueRecord.perfect).toBe(false);
      expect(nothingDueRecord.missedCents).toBe(0);
    });

    it('recomputes a frozen DayRecord cleanly when a past-day chore completion is sent back', () => {
      const initial = computeKidDayRecord({
        kid: { ...sam, habitIds: ['h-bed'] },
        date: day,
        chores: [
          {
            id: 'c-once',
            name: 'Clean room',
            icon: 'broom',
            rewardCents: 150,
            enabled: true,
            mode: 'each',
            kidIds: [sam.id],
            repeat: 'once',
            days: [],
            onceOn: day,
            penaltyCents: 75
          }
        ],
        completions: [
          {
            id: `c-once_${sam.id}_${day}`,
            choreId: 'c-once',
            kidId: sam.id,
            date: day,
            mode: 'each',
            status: 'pending',
            rewardCents: 150,
            submittedAt: '2026-06-15T20:00:00.000Z'
          }
        ],
        habits,
        habitChecks: [{ kidId: sam.id, habitId: 'h-bed', date: day }]
      });

      expect(initial.perfect).toBe(true);
      expect(initial.done).toBe(2);
      expect(initial.missedCents).toBe(0);

      const updated = recomputeDayRecordAfterChoreMissed(initial, 'c-once');
      expect(updated).not.toBeNull();
      expect(updated?.done).toBe(1);
      expect(updated?.due).toBe(2);
      expect(updated?.perfect).toBe(false);
      expect(updated?.missedCents).toBe(150);
      expect(updated?.items.find((item) => item.id === 'c-once')?.outcome).toBe('missed');
    });
  });

  describe('computeMissedOneTimePenalties & computePenaltyChargeCents', () => {
    const day = parseLocalDay('2026-06-15');
    const riley: RolloverKidInput = {
      id: 'kid-riley',
      name: 'Riley',
      habitIds: [],
      allowance: { cents: 0 },
      spendableCents: 200,
      allowNegative: false
    };
    const sam: RolloverKidInput = {
      id: 'kid-sam',
      name: 'Sam',
      habitIds: [],
      allowance: { cents: 0 },
      spendableCents: 20,
      allowNegative: true
    };

    it('charges each assigned active kid without a pending/approved completion in each mode, and charges nobody in race mode if any kid completed it', () => {
      const chores: RolloverChoreInput[] = [
        // One-time each mode: Riley pending (no charge), Sam missed (charged 100)
        {
          id: 'c-each',
          name: 'Homework folder',
          icon: 'book',
          rewardCents: 100,
          enabled: true,
          mode: 'each',
          kidIds: [riley.id, sam.id],
          repeat: 'once',
          days: [],
          onceOn: day,
          penaltyCents: 100
        },
        // One-time race mode where Riley completed (pending) -> nobody charged!
        {
          id: 'c-race-done',
          name: 'Bring in mail',
          icon: 'star',
          rewardCents: 50,
          enabled: true,
          mode: 'race',
          kidIds: [riley.id, sam.id],
          repeat: 'once',
          days: [],
          onceOn: day,
          penaltyCents: 75
        },
        // One-time race mode where nobody completed -> both assigned active kids charged!
        {
          id: 'c-race-missed',
          name: 'Water garden',
          icon: 'plant',
          rewardCents: 100,
          enabled: true,
          mode: 'race',
          kidIds: [riley.id, sam.id],
          repeat: 'once',
          days: [],
          onceOn: day,
          penaltyCents: 60
        },
        // Repeating chore or disabled or 0 penalty or different date -> ignored
        {
          id: 'c-daily',
          name: 'Daily chore',
          icon: 'broom',
          rewardCents: 50,
          enabled: true,
          mode: 'each',
          kidIds: [riley.id],
          repeat: 'daily',
          days: []
        },
        {
          id: 'c-disabled',
          name: 'Disabled once',
          icon: 'broom',
          rewardCents: 50,
          enabled: false,
          mode: 'each',
          kidIds: [riley.id],
          repeat: 'once',
          days: [],
          onceOn: day,
          penaltyCents: 50
        },
        {
          id: 'c-other-day',
          name: 'Tomorrow once',
          icon: 'broom',
          rewardCents: 50,
          enabled: true,
          mode: 'each',
          kidIds: [riley.id],
          repeat: 'once',
          days: [],
          onceOn: parseLocalDay('2026-06-16'),
          penaltyCents: 50
        }
      ];

      const completions: RolloverCompletionInput[] = [
        {
          id: `c-each_${riley.id}_${day}`,
          choreId: 'c-each',
          kidId: riley.id,
          date: day,
          mode: 'each',
          status: 'pending',
          rewardCents: 100,
          submittedAt: '2026-06-15T20:00:00.000Z'
        },
        {
          id: `c-race-done_race_${day}`,
          choreId: 'c-race-done',
          kidId: riley.id,
          date: day,
          mode: 'race',
          status: 'pending',
          rewardCents: 50,
          submittedAt: '2026-06-15T19:00:00.000Z'
        },
        // sent_back does NOT count as done!
        {
          id: `c-race-missed_race_${day}`,
          choreId: 'c-race-missed',
          kidId: sam.id,
          date: day,
          mode: 'race',
          status: 'sent_back',
          rewardCents: 100,
          submittedAt: '2026-06-15T18:00:00.000Z'
        }
      ];

      const penalties = computeMissedOneTimePenalties({
        date: day,
        chores,
        completions,
        activeKids: [riley, sam]
      });

      expect(penalties).toEqual([
        {
          ledgerId: `penalty_c-each_${sam.id}_${day}`,
          choreId: 'c-each',
          choreName: 'Homework folder',
          kidId: sam.id,
          date: day,
          penaltyCents: 100
        },
        {
          ledgerId: `penalty_c-race-missed_${riley.id}_${day}`,
          choreId: 'c-race-missed',
          choreName: 'Water garden',
          kidId: riley.id,
          date: day,
          penaltyCents: 60
        },
        {
          ledgerId: `penalty_c-race-missed_${sam.id}_${day}`,
          choreId: 'c-race-missed',
          choreName: 'Water garden',
          kidId: sam.id,
          date: day,
          penaltyCents: 60
        }
      ]);
    });

    it('clamps penalty at $0 when allowNegative is false and charges full penalty when allowNegative is true', () => {
      // allowNegative = false
      expect(
        computePenaltyChargeCents({ penaltyCents: 100, spendableCents: 250, allowNegative: false })
      ).toBe(100);
      expect(
        computePenaltyChargeCents({ penaltyCents: 100, spendableCents: 40, allowNegative: false })
      ).toBe(40);
      expect(
        computePenaltyChargeCents({ penaltyCents: 100, spendableCents: 0, allowNegative: false })
      ).toBe(0);
      expect(
        computePenaltyChargeCents({ penaltyCents: 100, spendableCents: -50, allowNegative: false })
      ).toBe(0);

      // allowNegative = true
      expect(
        computePenaltyChargeCents({ penaltyCents: 100, spendableCents: 40, allowNegative: true })
      ).toBe(100);
      expect(
        computePenaltyChargeCents({ penaltyCents: 100, spendableCents: 0, allowNegative: true })
      ).toBe(100);
      expect(
        computePenaltyChargeCents({ penaltyCents: 100, spendableCents: -50, allowNegative: true })
      ).toBe(100);
    });
  });

  describe('computePaydayAllowances', () => {
    it('pays full weekly allowance only to active kids whose payday matches the new local day weekday', () => {
      const friday = parseLocalDay('2026-06-19'); // weekday 5 (Friday)
      const saturday = parseLocalDay('2026-06-20'); // weekday 6 (Saturday)

      const kids: RolloverKidInput[] = [
        {
          id: 'kid-riley',
          name: 'Riley',
          habitIds: [],
          allowance: { cents: 500, payday: 5 },
          spendableCents: 0,
          allowNegative: false
        },
        {
          id: 'kid-sam',
          name: 'Sam',
          habitIds: [],
          allowance: { cents: 750, payday: 6 },
          spendableCents: 0,
          allowNegative: false
        },
        {
          id: 'kid-off',
          name: 'Casey',
          habitIds: [],
          allowance: { cents: 0, payday: 5 },
          spendableCents: 0,
          allowNegative: false
        }
      ];

      expect(computePaydayAllowances({ newDay: friday, activeKids: kids })).toEqual([
        {
          ledgerId: 'allowance_kid-riley_2026-06-19',
          kidId: 'kid-riley',
          date: friday,
          amountCents: 500
        }
      ]);

      expect(computePaydayAllowances({ newDay: saturday, activeKids: kids })).toEqual([
        {
          ledgerId: 'allowance_kid-sam_2026-06-20',
          kidId: 'kid-sam',
          date: saturday,
          amountCents: 750
        }
      ]);
    });
  });
});
