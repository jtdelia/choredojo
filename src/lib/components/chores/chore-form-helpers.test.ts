import { describe, expect, it } from 'vitest';
import {
  CHORE_REWARD_PRESETS_CENTS,
  formatCentsToDollarInput,
  formatChoreScheduleSummary,
  formatLocalDayShort,
  formatPendingAssignmentNote,
  parseChoreCreateFormData,
  parseChoreUpdateFormData,
  parseDollarAmountToCents,
  validateChoreCreateInput,
  WEEKDAY_OPTIONS,
  type ParentChoreItemClientView
} from './chore-form-helpers';

function makeFormData(entries: Array<[string, string]>): FormData {
  const formData = new FormData();
  for (const [key, value] of entries) {
    formData.append(key, value);
  }
  return formData;
}

describe('chore-form-helpers', () => {
  describe('parseDollarAmountToCents', () => {
    it('parses valid dollar strings with optional dollar sign and decimals', () => {
      expect(parseDollarAmountToCents('0.25', { minCents: 1, maxCents: 10000 })).toEqual({
        ok: true,
        cents: 25
      });
      expect(parseDollarAmountToCents('$1.00', { minCents: 1, maxCents: 10000 })).toEqual({
        ok: true,
        cents: 100
      });
      expect(parseDollarAmountToCents('5', { minCents: 1, maxCents: 10000 })).toEqual({
        ok: true,
        cents: 500
      });
      expect(parseDollarAmountToCents('1.5', { minCents: 1, maxCents: 10000 })).toEqual({
        ok: true,
        cents: 150
      });
      expect(parseDollarAmountToCents('100.00', { minCents: 1, maxCents: 10000 })).toEqual({
        ok: true,
        cents: 10000
      });
      expect(parseDollarAmountToCents('.75', { minCents: 1, maxCents: 10000 })).toEqual({
        ok: true,
        cents: 75
      });
    });

    it('supports optional empty values when allowEmpty is true', () => {
      expect(
        parseDollarAmountToCents('   ', { minCents: 0, maxCents: 10000, allowEmpty: true })
      ).toEqual({
        ok: true,
        cents: undefined
      });
      expect(
        parseDollarAmountToCents('0', { minCents: 0, maxCents: 10000, allowEmpty: true })
      ).toEqual({
        ok: true,
        cents: 0
      });
    });

    it('rejects empty, malformed, negative, or out-of-range dollar strings', () => {
      expect(parseDollarAmountToCents('', { minCents: 1, maxCents: 10000 }).ok).toBe(false);
      expect(parseDollarAmountToCents('0.00', { minCents: 1, maxCents: 10000 }).ok).toBe(false);
      expect(parseDollarAmountToCents('100.01', { minCents: 1, maxCents: 10000 }).ok).toBe(false);
      expect(parseDollarAmountToCents('-1.00', { minCents: 1, maxCents: 10000 }).ok).toBe(false);
      expect(parseDollarAmountToCents('1.234', { minCents: 1, maxCents: 10000 }).ok).toBe(false);
      expect(parseDollarAmountToCents('abc', { minCents: 1, maxCents: 10000 }).ok).toBe(false);
    });
  });

  describe('formatCentsToDollarInput', () => {
    it('formats integer cents into two-decimal dollar input values', () => {
      expect(formatCentsToDollarInput(25)).toBe('0.25');
      expect(formatCentsToDollarInput(100)).toBe('1.00');
      expect(formatCentsToDollarInput(10000)).toBe('100.00');
      expect(formatCentsToDollarInput(0)).toBe('0.00');
    });
  });

  describe('constants', () => {
    it('exposes the four SPEC reward presets and Mon-Sun weekday options', () => {
      expect(CHORE_REWARD_PRESETS_CENTS).toEqual([25, 50, 75, 100]);
      expect(WEEKDAY_OPTIONS.map((item) => item.day)).toEqual([1, 2, 3, 4, 5, 6, 0]);
    });
  });

  describe('parseChoreCreateFormData and parseChoreUpdateFormData', () => {
    it('parses a valid repeating custom-days chore for create', () => {
      const formData = makeFormData([
        ['name', '  Take out trash  '],
        ['icon', 'trash'],
        ['reward', '0.75'],
        ['kidIds', 'kid-1'],
        ['kidIds', 'kid-2'],
        ['mode', 'race'],
        ['repeat', 'custom'],
        ['days', '1'],
        ['days', '4'],
        ['startsOn', '2026-06-15'],
        ['endsOn', '2026-07-01'],
        ['onceOn', '2026-06-20'],
        ['penalty', '0.50']
      ]);

      const parsed = parseChoreCreateFormData(formData);
      expect(parsed).toEqual({
        ok: true,
        input: {
          name: 'Take out trash',
          icon: 'trash',
          rewardCents: 75,
          mode: 'race',
          kidIds: ['kid-1', 'kid-2'],
          repeat: 'custom',
          days: [1, 4],
          startsOn: '2026-06-15',
          endsOn: '2026-07-01'
        }
      });
    });

    it('parses a valid one-time chore with penalty and ignores repeating date bounds', () => {
      const formData = makeFormData([
        ['name', 'Wash the car'],
        ['icon', '🚗'],
        ['reward', '5.00'],
        ['kidIds', 'kid-1'],
        ['repeat', 'once'],
        ['onceOn', '2026-06-20'],
        ['penalty', '1.25'],
        ['startsOn', '2026-06-15']
      ]);

      const parsed = parseChoreCreateFormData(formData);
      expect(parsed).toEqual({
        ok: true,
        input: {
          name: 'Wash the car',
          icon: '🚗',
          rewardCents: 500,
          mode: 'each',
          kidIds: ['kid-1'],
          repeat: 'once',
          days: [],
          onceOn: '2026-06-20',
          penaltyCents: 125
        }
      });
    });

    it('clears optional fields with null on update when omitted', () => {
      const formData = makeFormData([
        ['name', 'Brush teeth'],
        ['icon', 'toothbrush'],
        ['reward', '0.25'],
        ['kidIds', 'kid-1'],
        ['mode', 'each'],
        ['repeat', 'daily'],
        ['startsOn', ''],
        ['endsOn', '']
      ]);

      const parsed = parseChoreUpdateFormData(formData);
      expect(parsed).toEqual({
        ok: true,
        input: {
          name: 'Brush teeth',
          icon: 'toothbrush',
          rewardCents: 25,
          mode: 'each',
          kidIds: ['kid-1'],
          repeat: 'daily',
          days: [],
          startsOn: null,
          endsOn: null,
          onceOn: null,
          penaltyCents: null
        }
      });
    });

    it('rejects invalid repeat, mode, weekday, reward, or penalty inputs', () => {
      expect(
        parseChoreCreateFormData(
          makeFormData([
            ['name', 'Test'],
            ['icon', 'broom'],
            ['reward', '0.50'],
            ['kidIds', 'kid-1'],
            ['repeat', 'monthly']
          ])
        ).ok
      ).toBe(false);

      expect(
        parseChoreCreateFormData(
          makeFormData([
            ['name', 'Test'],
            ['icon', 'broom'],
            ['reward', '0.50'],
            ['kidIds', 'kid-1'],
            ['mode', 'solo'],
            ['repeat', 'daily']
          ])
        ).ok
      ).toBe(false);

      expect(
        parseChoreCreateFormData(
          makeFormData([
            ['name', 'Test'],
            ['icon', 'broom'],
            ['reward', '0.50'],
            ['kidIds', 'kid-1'],
            ['repeat', 'once'],
            ['onceOn', '2026-06-20'],
            ['penalty', '999.99']
          ])
        ).ok
      ).toBe(false);
    });
  });

  describe('schedule and date formatting', () => {
    it('formats local days cleanly without timezone drift', () => {
      expect(formatLocalDayShort('2026-06-15')).toBe('Jun 15, 2026');
      expect(formatLocalDayShort('2026-01-05')).toBe('Jan 5, 2026');
    });

    it('formats schedule summaries for all repeat types', () => {
      const base: ParentChoreItemClientView = {
        id: 'c1',
        name: 'Brush teeth',
        icon: 'toothbrush',
        rewardCents: 25,
        enabled: true,
        mode: 'each',
        kidIds: ['k1'],
        kids: [{ id: 'k1', name: 'Riley', color: 'ocean', avatar: 'R' }],
        repeat: 'daily',
        days: [],
        group: 'daily',
        dueToday: true,
        pendingAssignment: null
      };

      expect(formatChoreScheduleSummary(base)).toBe('Every day');
      expect(
        formatChoreScheduleSummary({ ...base, repeat: 'weekdays', startsOn: '2026-06-15' })
      ).toBe('Weekdays · Starts Jun 15, 2026');
      expect(
        formatChoreScheduleSummary({
          ...base,
          repeat: 'weekends',
          startsOn: '2026-06-15',
          endsOn: '2026-06-30'
        })
      ).toBe('Weekends · Jun 15, 2026 – Jun 30, 2026');
      expect(formatChoreScheduleSummary({ ...base, repeat: 'custom', days: [1, 3, 5] })).toBe(
        'Mon, Wed, Fri'
      );
      expect(
        formatChoreScheduleSummary({
          ...base,
          repeat: 'once',
          onceOn: '2026-06-20',
          penaltyCents: 50
        })
      ).toBe('One time · Jun 20, 2026 · $0.50 penalty if missed');
    });

    it('formats pending next-day assignment notes', () => {
      expect(
        formatPendingAssignmentNote({
          effectiveFrom: '2026-06-16',
          mode: 'race',
          kidIds: ['k1', 'k2'],
          kids: [
            { id: 'k1', name: 'Riley', color: 'ocean', avatar: 'R' },
            { id: 'k2', name: 'Sam', color: 'forest', avatar: 'S' }
          ]
        })
      ).toBe('Starting Jun 16, 2026: First to finish · Riley, Sam');
    });
  });

  describe('validateChoreCreateInput', () => {
    it('accepts valid repeating and one-time chores and rejects domain violations', () => {
      expect(
        validateChoreCreateInput({
          name: '  Mow the lawn  ',
          icon: 'plant',
          rewardCents: 500,
          mode: 'race',
          kidIds: ['k1', 'k2', 'k1'],
          repeat: 'custom',
          days: [5, 1],
          startsOn: '2026-06-01',
          endsOn: '2026-06-30'
        })
      ).toEqual({
        ok: true,
        input: {
          name: 'Mow the lawn',
          icon: 'plant',
          rewardCents: 500,
          mode: 'race',
          kidIds: ['k1', 'k2'],
          repeat: 'custom',
          days: [1, 5],
          startsOn: '2026-06-01',
          endsOn: '2026-06-30'
        }
      });

      expect(
        validateChoreCreateInput({
          name: 'Clean garage',
          icon: '🧹',
          rewardCents: 300,
          mode: 'each',
          kidIds: ['k1'],
          repeat: 'once',
          days: [],
          onceOn: '2026-06-20',
          penaltyCents: 100
        }).ok
      ).toBe(true);

      // Missing name, missing kids, race with 1 kid, custom with 0 days, inverted bounds, invalid calendar date
      expect(
        validateChoreCreateInput({
          name: '   ',
          icon: 'plant',
          rewardCents: 100,
          mode: 'each',
          kidIds: ['k1'],
          repeat: 'daily',
          days: []
        }).ok
      ).toBe(false);
      expect(
        validateChoreCreateInput({
          name: 'Race solo',
          icon: 'plant',
          rewardCents: 100,
          mode: 'race',
          kidIds: ['k1'],
          repeat: 'daily',
          days: []
        }).ok
      ).toBe(false);
      expect(
        validateChoreCreateInput({
          name: 'Custom none',
          icon: 'plant',
          rewardCents: 100,
          mode: 'each',
          kidIds: ['k1'],
          repeat: 'custom',
          days: []
        }).ok
      ).toBe(false);
      expect(
        validateChoreCreateInput({
          name: 'Bad bounds',
          icon: 'plant',
          rewardCents: 100,
          mode: 'each',
          kidIds: ['k1'],
          repeat: 'daily',
          days: [],
          startsOn: '2026-06-20',
          endsOn: '2026-06-10'
        }).ok
      ).toBe(false);
      expect(
        validateChoreCreateInput({
          name: 'Invalid date',
          icon: 'plant',
          rewardCents: 100,
          mode: 'each',
          kidIds: ['k1'],
          repeat: 'once',
          days: [],
          onceOn: '2026-02-30'
        }).ok
      ).toBe(false);
    });
  });
});
