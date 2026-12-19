import { describe, expect, it } from 'vitest';
import type { KidHomeBeltTileView } from '$lib/server/family-service';
import type { CelebrationRecord } from '$lib/server/store';
import {
  beltBadgeTokens,
  computeBeltProgress,
  computeProgressRingGeometry,
  formatStreakLabel,
  parseCelebrationIdsFromFormData,
  parseDollarAmountToCents,
  summarizeCelebrations
} from './home-helpers';

describe('kid home helpers', () => {
  describe('parseDollarAmountToCents', () => {
    it('parses valid dollar strings into integer cents without float drift', () => {
      expect(parseDollarAmountToCents('0.01')).toEqual({ ok: true, cents: 1 });
      expect(parseDollarAmountToCents('0.25')).toEqual({ ok: true, cents: 25 });
      expect(parseDollarAmountToCents('$1.15')).toEqual({ ok: true, cents: 115 });
      expect(parseDollarAmountToCents('2')).toEqual({ ok: true, cents: 200 });
      expect(parseDollarAmountToCents('19.99')).toEqual({ ok: true, cents: 1999 });
      expect(parseDollarAmountToCents('100')).toEqual({ ok: true, cents: 10000 });
      expect(parseDollarAmountToCents('100.00')).toEqual({ ok: true, cents: 10000 });
      expect(parseDollarAmountToCents(' 4.5 ')).toEqual({ ok: true, cents: 450 });
    });

    it('rejects empty, malformed, out-of-range, or >2 decimal values', () => {
      expect(parseDollarAmountToCents('').ok).toBe(false);
      expect(parseDollarAmountToCents('0').ok).toBe(false);
      expect(parseDollarAmountToCents('0.00').ok).toBe(false);
      expect(parseDollarAmountToCents('-1.00').ok).toBe(false);
      expect(parseDollarAmountToCents('100.01').ok).toBe(false);
      expect(parseDollarAmountToCents('1.234').ok).toBe(false);
      expect(parseDollarAmountToCents('abc').ok).toBe(false);
    });
  });

  describe('computeProgressRingGeometry', () => {
    it('computes SVG dash geometry for partial, full, and empty due counts', () => {
      const empty = computeProgressRingGeometry(0, 0, 26);
      expect(empty.ratio).toBe(0);
      expect(empty.percent).toBe(0);
      expect(empty.dashOffset).toBeCloseTo(empty.circumference, 5);

      const half = computeProgressRingGeometry(2, 4, 26);
      expect(half.ratio).toBe(0.5);
      expect(half.percent).toBe(50);
      expect(half.dashOffset).toBeCloseTo(half.circumference / 2, 5);

      const full = computeProgressRingGeometry(5, 4, 26);
      expect(full.ratio).toBe(1);
      expect(full.percent).toBe(100);
      expect(full.dashOffset).toBeCloseTo(0, 5);
    });
  });

  describe('computeBeltProgress', () => {
    it('formats progress toward the next belt', () => {
      const white: KidHomeBeltTileView = {
        belt: 'white',
        beltName: 'White',
        perfectDays: 3,
        currentBeltMinDays: 0,
        nextBelt: 'yellow',
        nextBeltName: 'Yellow',
        nextBeltDays: 7,
        daysToNextBelt: 4
      };
      expect(computeBeltProgress(white)).toEqual({
        progressPct: 43,
        label: '3 / 7 perfect days to Yellow'
      });
    });

    it('handles the top black belt cleanly', () => {
      const black: KidHomeBeltTileView = {
        belt: 'black',
        beltName: 'Black',
        perfectDays: 215,
        currentBeltMinDays: 200,
        nextBelt: null,
        nextBeltName: null,
        nextBeltDays: null,
        daysToNextBelt: 0
      };
      expect(computeBeltProgress(black)).toEqual({
        progressPct: 100,
        label: '215 perfect days · Top belt!'
      });
    });
  });

  describe('beltBadgeTokens', () => {
    it('returns styling tokens for every belt rank', () => {
      expect(beltBadgeTokens('white').swatchClass).toContain('bg-belt-white');
      expect(beltBadgeTokens('yellow').swatchClass).toContain('bg-belt-yellow');
      expect(beltBadgeTokens('black').swatchClass).toContain('bg-belt-black');
    });
  });

  describe('formatStreakLabel', () => {
    it('formats streak counts concisely', () => {
      expect(formatStreakLabel(0)).toBe('0-day streak');
      expect(formatStreakLabel(1)).toBe('1-day streak');
      expect(formatStreakLabel(12)).toBe('12-day streak');
    });
  });

  describe('summarizeCelebrations', () => {
    it('summarizes multiple unseen approval celebrations with old -> new balance', () => {
      const records: CelebrationRecord[] = [
        {
          id: 'cel-1',
          kidId: 'kid-1',
          kind: 'approval',
          createdAt: '2026-06-15T18:00:00.000Z',
          payload: {
            source: 'completion',
            refId: 'comp-1',
            title: 'Make bed',
            amountCents: 50,
            oldBalanceCents: 100,
            newBalanceCents: 150
          }
        },
        {
          id: 'cel-2',
          kidId: 'kid-1',
          kind: 'approval',
          createdAt: '2026-06-15T18:05:00.000Z',
          payload: {
            source: 'request',
            refId: 'req-1',
            title: 'Washed the car',
            amountCents: 200,
            oldBalanceCents: 150,
            newBalanceCents: 350
          }
        }
      ];

      const summary = summarizeCelebrations(records);
      expect(summary.celebrationIds).toEqual(['cel-1', 'cel-2']);
      expect(summary.oldBalanceCents).toBe(100);
      expect(summary.newBalanceCents).toBe(350);
      expect(summary.items).toEqual([
        {
          id: 'cel-1',
          kind: 'approval',
          title: 'Make bed',
          subtitle: 'Chore approved',
          amountCents: 50
        },
        {
          id: 'cel-2',
          kind: 'approval',
          title: 'Washed the car',
          subtitle: 'Request approved',
          amountCents: 200
        }
      ]);
    });

    it('orders same-timestamp approval celebrations by balance progression regardless of ID order', () => {
      const records: CelebrationRecord[] = [
        {
          id: 'cel-a-second-approved',
          kidId: 'kid-1',
          kind: 'approval',
          createdAt: '2026-06-15T18:00:00.000Z',
          payload: {
            source: 'completion',
            refId: 'comp-2',
            title: 'Sweep porch',
            amountCents: 50,
            oldBalanceCents: 75,
            newBalanceCents: 125
          }
        },
        {
          id: 'cel-z-first-approved',
          kidId: 'kid-1',
          kind: 'approval',
          createdAt: '2026-06-15T18:00:00.000Z',
          payload: {
            source: 'completion',
            refId: 'comp-1',
            title: 'Take out trash',
            amountCents: 75,
            oldBalanceCents: 0,
            newBalanceCents: 75
          }
        }
      ];

      const summary = summarizeCelebrations(records);
      expect(summary.celebrationIds).toEqual(['cel-z-first-approved', 'cel-a-second-approved']);
      expect(summary.oldBalanceCents).toBe(0);
      expect(summary.newBalanceCents).toBe(125);
    });

    it('summarizes badge and belt celebrations without crashing', () => {
      const records: CelebrationRecord[] = [
        {
          id: 'cel-badge',
          kidId: 'kid-1',
          kind: 'badge',
          createdAt: '2026-06-15T18:00:00.000Z',
          payload: { title: 'First dollar' }
        },
        {
          id: 'cel-belt',
          kidId: 'kid-1',
          kind: 'belt',
          createdAt: '2026-06-15T18:01:00.000Z',
          payload: { beltName: 'Yellow' }
        }
      ];

      const summary = summarizeCelebrations(records);
      expect(summary.oldBalanceCents).toBeUndefined();
      expect(summary.newBalanceCents).toBeUndefined();
      expect(summary.items).toEqual([
        { id: 'cel-badge', kind: 'badge', title: 'First dollar' },
        { id: 'cel-belt', kind: 'belt', title: 'Yellow belt' }
      ]);
    });

    it('formats belt-only celebrations with a belt-specific heading and subtitle', () => {
      const records: CelebrationRecord[] = [
        {
          id: 'belt_kid-1_yellow',
          kidId: 'kid-1',
          kind: 'belt',
          createdAt: '2026-06-15T18:01:00.000Z',
          payload: {
            belt: 'yellow',
            beltName: 'Yellow',
            previousBelt: 'white',
            perfectDays: 7,
            title: 'Yellow belt',
            subtitle: '7 perfect days reached'
          }
        }
      ];

      const summary = summarizeCelebrations(records);
      expect(summary.title).toBe('New belt earned!');
      expect(summary.description).toBe('You moved up the belt ladder.');
      expect(summary.items).toEqual([
        {
          id: 'belt_kid-1_yellow',
          kind: 'belt',
          title: 'Yellow belt',
          subtitle: '7 perfect days reached'
        }
      ]);
    });

    it('formats badge celebrations using badgeName, description, and optional icon', () => {
      const singleBadge: CelebrationRecord[] = [
        {
          id: 'badge_kid-1_early_bird',
          kidId: 'kid-1',
          kind: 'badge',
          createdAt: '2026-06-15T14:30:00.000Z',
          payload: {
            badgeKey: 'early_bird',
            badgeName: 'Early bird',
            description: 'Check off a chore before 8:00 AM.',
            icon: '🌅'
          }
        }
      ];

      const singleSummary = summarizeCelebrations(singleBadge);
      expect(singleSummary.title).toBe('New badge earned!');
      expect(singleSummary.description).toBe('You unlocked a milestone badge.');
      expect(singleSummary.oldBalanceCents).toBeUndefined();
      expect(singleSummary.items).toEqual([
        {
          id: 'badge_kid-1_early_bird',
          kind: 'badge',
          title: 'Early bird',
          subtitle: 'Check off a chore before 8:00 AM.',
          icon: '🌅'
        }
      ]);

      const multipleBadges: CelebrationRecord[] = [
        ...singleBadge,
        {
          id: 'badge_kid-1_first_dollar',
          kidId: 'kid-1',
          kind: 'badge',
          createdAt: '2026-06-15T16:00:00.000Z',
          payload: {
            badgeKey: 'first_dollar',
            badgeName: 'First dollar',
            description: 'Earn $1.00 or more in total.'
          }
        }
      ];

      const multiSummary = summarizeCelebrations(multipleBadges);
      expect(multiSummary.title).toBe('New badges earned!');
      expect(multiSummary.description).toBe('You unlocked 2 milestone badges.');
      expect(multiSummary.items).toHaveLength(2);
    });

    it('keeps Nice work! title when approval and badge celebrations arrive together', () => {
      const mixed: CelebrationRecord[] = [
        {
          id: 'cel-approval',
          kidId: 'kid-1',
          kind: 'approval',
          createdAt: '2026-06-15T18:00:00.000Z',
          payload: {
            source: 'completion',
            refId: 'comp-1',
            title: 'Mow lawn',
            amountCents: 150,
            oldBalanceCents: 0,
            newBalanceCents: 150
          }
        },
        {
          id: 'badge_kid-1_first_dollar',
          kidId: 'kid-1',
          kind: 'badge',
          createdAt: '2026-06-15T18:00:00.000Z',
          payload: {
            badgeKey: 'first_dollar',
            badgeName: 'First dollar',
            description: 'Earn $1.00 or more in total.',
            icon: '💵'
          }
        }
      ];

      const summary = summarizeCelebrations(mixed);
      expect(summary.title).toBe('Nice work!');
      expect(summary.description).toBe('Your approval and a new badge are in.');
      expect(summary.oldBalanceCents).toBe(0);
      expect(summary.newBalanceCents).toBe(150);
      expect(summary.items).toEqual([
        {
          id: 'cel-approval',
          kind: 'approval',
          title: 'Mow lawn',
          subtitle: 'Chore approved',
          amountCents: 150
        },
        {
          id: 'badge_kid-1_first_dollar',
          kind: 'badge',
          title: 'First dollar',
          subtitle: 'Earn $1.00 or more in total.',
          icon: '💵'
        }
      ]);
    });
  });

  describe('parseCelebrationIdsFromFormData', () => {
    it('extracts deduplicated IDs from repeated fields or comma-separated field', () => {
      const repeated = new FormData();
      repeated.append('celebrationId', 'cel-1');
      repeated.append('celebrationId', 'cel-2');
      repeated.append('celebrationId', 'cel-1');
      expect(parseCelebrationIdsFromFormData(repeated)).toEqual(['cel-1', 'cel-2']);

      const csv = new FormData();
      csv.set('celebrationIds', 'cel-3, cel-4, ');
      expect(parseCelebrationIdsFromFormData(csv)).toEqual(['cel-3', 'cel-4']);
    });
  });
});
