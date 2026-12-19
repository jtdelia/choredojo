import { describe, expect, it } from 'vitest';
import {
  ALL_WEEK_PERFECT_DAYS,
  BADGE_CATALOG,
  BADGE_KEYS,
  computeActiveGoalsTotalCents,
  computeLifetimeEarningsCents,
  EARLY_BIRD_CUTOFF_HOUR,
  evaluateNewBadges,
  FIRST_DOLLAR_THRESHOLD_CENTS,
  getBadgeDefinition,
  getLocalHour,
  hasPerfectMondaySundayWeek,
  isBadgeEarningLedgerEntry,
  isBeforeEarlyBirdCutoff,
  isValidBadgeKey,
  isValidIcon,
  makeBadgeCelebrationId,
  parseLocalDay,
  STREAK_5_THRESHOLD_DAYS,
  STREAK_7_THRESHOLD_DAYS,
  SUPER_SAVER_THRESHOLD_CENTS,
  type BadgeDayRecordInput,
  type BadgeKey
} from './index';

describe('badges domain module', () => {
  describe('catalog and deterministic celebration IDs', () => {
    it('defines all 6 one-time Badges with stable keys, names, descriptions, and valid icons', () => {
      expect(BADGE_KEYS).toEqual([
        'first_dollar',
        'streak_5',
        'streak_7',
        'super_saver',
        'early_bird',
        'all_week'
      ]);
      expect(BADGE_CATALOG).toHaveLength(6);

      const expectedNames: Record<BadgeKey, string> = {
        first_dollar: 'First dollar',
        streak_5: '5-day streak',
        streak_7: '7-day streak',
        super_saver: 'Super saver',
        early_bird: 'Early bird',
        all_week: 'All week'
      };

      for (const key of BADGE_KEYS) {
        expect(isValidBadgeKey(key)).toBe(true);
        const def = getBadgeDefinition(key);
        expect(def.key).toBe(key);
        expect(def.name).toBe(expectedNames[key]);
        expect(def.description.trim().length).toBeGreaterThan(0);
        expect(isValidIcon(def.icon)).toBe(true);
      }

      expect(isValidBadgeKey('unknown_badge')).toBe(false);
      expect(FIRST_DOLLAR_THRESHOLD_CENTS).toBe(100);
      expect(STREAK_5_THRESHOLD_DAYS).toBe(5);
      expect(STREAK_7_THRESHOLD_DAYS).toBe(7);
      expect(SUPER_SAVER_THRESHOLD_CENTS).toBe(1000);
      expect(EARLY_BIRD_CUTOFF_HOUR).toBe(8);
      expect(ALL_WEEK_PERFECT_DAYS).toBe(7);
    });

    it('builds deterministic idempotent Badge Celebration IDs and validates inputs', () => {
      expect(makeBadgeCelebrationId('kid-riley', 'first_dollar')).toBe(
        'badge_kid-riley_first_dollar'
      );
      expect(makeBadgeCelebrationId('kid-riley', 'all_week')).toBe('badge_kid-riley_all_week');
      expect(() => makeBadgeCelebrationId('', 'first_dollar')).toThrow(RangeError);
      expect(() => makeBadgeCelebrationId('   ', 'first_dollar')).toThrow(RangeError);
      expect(() => makeBadgeCelebrationId('kid-riley', 'bogus' as BadgeKey)).toThrow(RangeError);
    });
  });

  describe('first_dollar condition', () => {
    it('counts only positive chore_reward, request_reward, and allowance ledger entries', () => {
      expect(isBadgeEarningLedgerEntry({ kind: 'chore_reward', amountCents: 50 })).toBe(true);
      expect(isBadgeEarningLedgerEntry({ kind: 'request_reward', amountCents: 25 })).toBe(true);
      expect(isBadgeEarningLedgerEntry({ kind: 'allowance', amountCents: 500 })).toBe(true);
      expect(isBadgeEarningLedgerEntry({ kind: 'chore_reward', amountCents: 0 })).toBe(false);
      expect(isBadgeEarningLedgerEntry({ kind: 'parent_adjustment', amountCents: 500 })).toBe(
        false
      );
      expect(isBadgeEarningLedgerEntry({ kind: 'vault_release', amountCents: 500 })).toBe(false);
      expect(isBadgeEarningLedgerEntry({ kind: 'goal_deposit', amountCents: 500 })).toBe(false);
      expect(isBadgeEarningLedgerEntry({ kind: 'goal_transfer_in', amountCents: 500 })).toBe(false);
      expect(isBadgeEarningLedgerEntry({ kind: 'cashout', amountCents: -500 })).toBe(false);
      expect(isBadgeEarningLedgerEntry({ kind: 'penalty', amountCents: -200 })).toBe(false);

      const lifetime = computeLifetimeEarningsCents([
        { kind: 'chore_reward', amountCents: 50 },
        { kind: 'request_reward', amountCents: 49 },
        { kind: 'parent_adjustment', amountCents: 500 },
        { kind: 'penalty', amountCents: -100 }
      ]);
      expect(lifetime).toBe(99);
    });

    it('awards first_dollar at exactly 100 cents lifetime earnings even if money was spent', () => {
      expect(
        evaluateNewBadges({
          existingBadges: {},
          ledgerEntries: [
            { kind: 'chore_reward', amountCents: 50 },
            { kind: 'request_reward', amountCents: 49 }
          ]
        })
      ).toEqual([]);

      expect(
        evaluateNewBadges({
          existingBadges: {},
          ledgerEntries: [
            { kind: 'chore_reward', amountCents: 50 },
            { kind: 'cashout', amountCents: -50 },
            { kind: 'request_reward', amountCents: 50 }
          ]
        })
      ).toEqual(['first_dollar']);

      expect(
        evaluateNewBadges({
          existingBadges: {},
          ledgerEntries: [{ kind: 'allowance', amountCents: 100 }]
        })
      ).toEqual(['first_dollar']);
    });
  });

  describe('streak_5 and streak_7 conditions', () => {
    it('awards streak_5 at 5 and both streak_5 and streak_7 at 7 (using current or best)', () => {
      expect(
        evaluateNewBadges({
          existingBadges: {},
          streak: { current: 4, best: 4 }
        })
      ).toEqual([]);

      expect(
        evaluateNewBadges({
          existingBadges: {},
          streak: { current: 5, best: 5 }
        })
      ).toEqual(['streak_5']);

      expect(
        evaluateNewBadges({
          existingBadges: {},
          streak: { current: 0, best: 5 }
        })
      ).toEqual(['streak_5']);

      expect(
        evaluateNewBadges({
          existingBadges: {},
          streak: { current: 7, best: 7 }
        })
      ).toEqual(['streak_5', 'streak_7']);

      expect(
        evaluateNewBadges({
          existingBadges: { streak_5: '2026-06-05T19:00:00.000Z' },
          streak: { current: 2, best: 7 }
        })
      ).toEqual(['streak_7']);
    });
  });

  describe('super_saver condition', () => {
    it('sums active Goals simultaneously and ignores archived Goals', () => {
      expect(
        computeActiveGoalsTotalCents([
          { balanceCents: 600 },
          { balanceCents: 400 },
          { balanceCents: 1500, archivedAt: '2026-06-01T00:00:00.000Z' }
        ])
      ).toBe(1000);

      expect(
        evaluateNewBadges({
          existingBadges: {},
          goals: [
            { balanceCents: 500 },
            { balanceCents: 499 },
            { balanceCents: 5000, archivedAt: '2026-06-01T00:00:00.000Z' }
          ]
        })
      ).toEqual([]);

      expect(
        evaluateNewBadges({
          existingBadges: {},
          goals: [{ balanceCents: 600 }, { balanceCents: 400 }]
        })
      ).toEqual(['super_saver']);
    });
  });

  describe('early_bird condition and DST-safe local hour', () => {
    it('extracts local hour cleanly across midnight, 07:59, 08:00, and DST transitions', () => {
      // UTC midnight -> hour 0 (< 8)
      expect(getLocalHour(new Date('2026-06-15T00:00:00.000Z'), 'UTC')).toBe(0);
      expect(isBeforeEarlyBirdCutoff('2026-06-15T00:00:00.000Z', 'UTC')).toBe(true);

      // America/Los_Angeles summer (PDT = UTC-7):
      // 07:59:59 PDT = 14:59:59 UTC -> hour 7 -> true
      // 08:00:00 PDT = 15:00:00 UTC -> hour 8 -> false
      expect(getLocalHour(new Date('2026-06-15T14:59:59.999Z'), 'America/Los_Angeles')).toBe(7);
      expect(isBeforeEarlyBirdCutoff('2026-06-15T14:59:59.999Z', 'America/Los_Angeles')).toBe(true);
      expect(getLocalHour(new Date('2026-06-15T15:00:00.000Z'), 'America/Los_Angeles')).toBe(8);
      expect(isBeforeEarlyBirdCutoff('2026-06-15T15:00:00.000Z', 'America/Los_Angeles')).toBe(
        false
      );

      // America/Los_Angeles winter (PST = UTC-8):
      // 07:30 PST = 15:30 UTC -> hour 7 -> true (same UTC hour would be 08:30 in summer!)
      // 08:00 PST = 16:00 UTC -> hour 8 -> false
      expect(getLocalHour(new Date('2026-01-15T15:30:00.000Z'), 'America/Los_Angeles')).toBe(7);
      expect(isBeforeEarlyBirdCutoff('2026-01-15T15:30:00.000Z', 'America/Los_Angeles')).toBe(true);
      expect(getLocalHour(new Date('2026-01-15T16:00:00.000Z'), 'America/Los_Angeles')).toBe(8);
      expect(isBeforeEarlyBirdCutoff('2026-01-15T16:00:00.000Z', 'America/Los_Angeles')).toBe(
        false
      );

      // DST spring-forward day 2026-03-08 in America/Los_Angeles (clocks jump 02:00 PST -> 03:00 PDT):
      // 07:45 PDT = 14:45 UTC -> hour 7 -> true; 08:00 PDT = 15:00 UTC -> hour 8 -> false
      expect(isBeforeEarlyBirdCutoff('2026-03-08T14:45:00.000Z', 'America/Los_Angeles')).toBe(true);
      expect(isBeforeEarlyBirdCutoff('2026-03-08T15:00:00.000Z', 'America/Los_Angeles')).toBe(
        false
      );

      // DST fall-back day 2026-11-01 in America/Los_Angeles (clocks fall 02:00 PDT -> 01:00 PST):
      // 07:45 PST = 15:45 UTC -> hour 7 -> true; 08:00 PST = 16:00 UTC -> hour 8 -> false
      expect(isBeforeEarlyBirdCutoff('2026-11-01T15:45:00.000Z', 'America/Los_Angeles')).toBe(true);
      expect(isBeforeEarlyBirdCutoff('2026-11-01T16:00:00.000Z', 'America/Los_Angeles')).toBe(
        false
      );

      // Positive offset timezone (Asia/Tokyo = UTC+9):
      // 2026-06-14T22:59:00Z = 2026-06-15 07:59 JST -> true
      // 2026-06-14T23:00:00Z = 2026-06-15 08:00 JST -> false
      expect(isBeforeEarlyBirdCutoff('2026-06-14T22:59:00.000Z', 'Asia/Tokyo')).toBe(true);
      expect(isBeforeEarlyBirdCutoff('2026-06-14T23:00:00.000Z', 'Asia/Tokyo')).toBe(false);
    });

    it('awards early_bird via evaluateNewBadges when any submitted timestamp is before 08:00 local', () => {
      expect(
        evaluateNewBadges({
          existingBadges: {},
          timezone: 'America/Los_Angeles',
          submittedChoreTimestamps: ['2026-06-15T15:00:00.000Z', '2026-06-15T19:00:00.000Z']
        })
      ).toEqual([]);

      expect(
        evaluateNewBadges({
          existingBadges: {},
          timezone: 'America/Los_Angeles',
          submittedChoreTimestamps: ['2026-06-15T19:00:00.000Z', '2026-06-16T14:30:00.000Z']
        })
      ).toEqual(['early_bird']);
    });
  });

  describe('all_week condition', () => {
    const perfectDay = (isoDate: string): BadgeDayRecordInput => ({
      date: parseLocalDay(isoDate),
      due: 2,
      done: 2,
      perfect: true
    });

    const missedDay = (isoDate: string): BadgeDayRecordInput => ({
      date: parseLocalDay(isoDate),
      due: 2,
      done: 1,
      perfect: false
    });

    const neutralDay = (isoDate: string): BadgeDayRecordInput => ({
      date: parseLocalDay(isoDate),
      due: 0,
      done: 0,
      perfect: false
    });

    it('awards all_week only when all 7 days of a Monday–Sunday week are Perfect days', () => {
      // 2026-06-08 (Mon) .. 2026-06-14 (Sun): all 7 perfect
      const fullMonSun = [
        perfectDay('2026-06-08'),
        perfectDay('2026-06-09'),
        perfectDay('2026-06-10'),
        perfectDay('2026-06-11'),
        perfectDay('2026-06-12'),
        perfectDay('2026-06-13'),
        perfectDay('2026-06-14')
      ];
      expect(hasPerfectMondaySundayWeek(fullMonSun)).toBe(true);
      expect(
        evaluateNewBadges({
          existingBadges: {},
          dayRecords: fullMonSun
        })
      ).toEqual(['all_week']);

      // 7 consecutive Perfect days split across two weeks (Wed Jun 10 .. Tue Jun 16) -> NOT all_week!
      const splitAcrossWeeks = [
        perfectDay('2026-06-10'), // Wed
        perfectDay('2026-06-11'), // Thu
        perfectDay('2026-06-12'), // Fri
        perfectDay('2026-06-13'), // Sat
        perfectDay('2026-06-14'), // Sun
        perfectDay('2026-06-15'), // Mon
        perfectDay('2026-06-16') // Tue
      ];
      expect(hasPerfectMondaySundayWeek(splitAcrossWeeks)).toBe(false);
      expect(
        evaluateNewBadges({
          existingBadges: {},
          streak: { current: 7, best: 7 },
          dayRecords: splitAcrossWeeks
        })
      ).toEqual(['streak_5', 'streak_7']);

      // Mon-Fri perfect + Sat-Sun neutral (due=0) -> NOT all_week (only 5 perfect days)
      const weekdaysOnly = [
        perfectDay('2026-06-08'),
        perfectDay('2026-06-09'),
        perfectDay('2026-06-10'),
        perfectDay('2026-06-11'),
        perfectDay('2026-06-12'),
        neutralDay('2026-06-13'),
        neutralDay('2026-06-14')
      ];
      expect(hasPerfectMondaySundayWeek(weekdaysOnly)).toBe(false);

      // 6 perfect + 1 missed in same week -> NOT all_week
      const sixAndMissed = [
        perfectDay('2026-06-08'),
        perfectDay('2026-06-09'),
        perfectDay('2026-06-10'),
        missedDay('2026-06-11'),
        perfectDay('2026-06-12'),
        perfectDay('2026-06-13'),
        perfectDay('2026-06-14')
      ];
      expect(hasPerfectMondaySundayWeek(sixAndMissed)).toBe(false);
    });
  });

  describe('monotonicity (never re-awards or revokes existing badges)', () => {
    it('returns only newly earned badge keys and never revokes already-earned badges', () => {
      const existingBadges: Record<string, string> = {
        first_dollar: '2026-06-01T19:00:00.000Z',
        streak_5: '2026-06-05T19:00:00.000Z',
        super_saver: '2026-06-03T19:00:00.000Z'
      };

      const newlyEarned = evaluateNewBadges({
        existingBadges,
        ledgerEntries: [{ kind: 'chore_reward', amountCents: 200 }],
        streak: { current: 7, best: 7 },
        goals: [{ balanceCents: 0 }], // spent down from $10 to $0
        timezone: 'America/Los_Angeles',
        submittedChoreTimestamps: ['2026-06-07T14:15:00.000Z']
      });

      expect(newlyEarned).toEqual(['streak_7', 'early_bird']);
      expect(existingBadges).toEqual({
        first_dollar: '2026-06-01T19:00:00.000Z',
        streak_5: '2026-06-05T19:00:00.000Z',
        super_saver: '2026-06-03T19:00:00.000Z'
      });
    });
  });
});
