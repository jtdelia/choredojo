import { describe, expect, it } from 'vitest';
import { parseLocalDay } from '$lib/server/domain';
import {
  computeBarHeightPct,
  formatBadgeEarnedDate,
  formatDayCountLabel,
  formatShortDateRange,
  formatWeeklyChartSummary
} from './progress-helpers';

describe('kid progress helpers', () => {
  describe('computeBarHeightPct', () => {
    it('returns 0 when earnedCents is 0 or negative', () => {
      expect(computeBarHeightPct(0, 500)).toBe(0);
      expect(computeBarHeightPct(-50, 500)).toBe(0);
      expect(computeBarHeightPct(0, 0)).toBe(0);
    });

    it('scales positive bars proportionally with a visible minimum floor', () => {
      expect(computeBarHeightPct(500, 500)).toBe(100);
      expect(computeBarHeightPct(250, 500)).toBe(50);
      expect(computeBarHeightPct(10, 1000)).toBe(12); // minimum visible bar height
    });
  });

  describe('formatDayCountLabel', () => {
    it('formats singular and plural day counts cleanly', () => {
      expect(formatDayCountLabel(0)).toBe('0 days');
      expect(formatDayCountLabel(1)).toBe('1 day');
      expect(formatDayCountLabel(12)).toBe('12 days');
    });
  });

  describe('formatShortDateRange', () => {
    it('formats same-month and cross-month Monday–Sunday ranges', () => {
      expect(formatShortDateRange(parseLocalDay('2026-06-15'), parseLocalDay('2026-06-21'))).toBe(
        'Jun 15 – 21'
      );
      expect(formatShortDateRange(parseLocalDay('2026-06-29'), parseLocalDay('2026-07-05'))).toBe(
        'Jun 29 – Jul 5'
      );
    });
  });

  describe('formatWeeklyChartSummary', () => {
    it('produces an accessible summary of weekly earnings across all 7 days', () => {
      const summary = formatWeeklyChartSummary(1125, [
        { shortLabel: 'Mon', earnedCents: 600 },
        { shortLabel: 'Tue', earnedCents: 175 },
        { shortLabel: 'Wed', earnedCents: 350 },
        { shortLabel: 'Thu', earnedCents: 0 },
        { shortLabel: 'Fri', earnedCents: 0 },
        { shortLabel: 'Sat', earnedCents: 0 },
        { shortLabel: 'Sun', earnedCents: 0 }
      ]);

      expect(summary).toContain('$11.25');
      expect(summary).toContain('Mon $6.00');
      expect(summary).toContain('Tue $1.75');
      expect(summary).toContain('Wed $3.50');
    });
  });

  describe('formatBadgeEarnedDate', () => {
    it('formats ISO timestamps in the family timezone and handles invalid dates gracefully', () => {
      // 2026-06-16T03:30:00.000Z is Jun 15 in America/Los_Angeles (PDT = UTC-7), Jun 16 in UTC
      expect(formatBadgeEarnedDate('2026-06-16T03:30:00.000Z', 'America/Los_Angeles')).toBe(
        'Jun 15, 2026'
      );
      expect(formatBadgeEarnedDate('2026-06-16T03:30:00.000Z', 'UTC')).toBe('Jun 16, 2026');
      expect(formatBadgeEarnedDate('not-a-date', 'UTC')).toBe('');
    });
  });
});
