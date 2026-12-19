import { describe, expect, it } from 'vitest';
import { computeCountUpDurationMs, formatUsdCents, interpolateCents } from './count-up';

describe('count-up', () => {
  describe('formatUsdCents', () => {
    it('formats zero, positive, negative, and grouped dollar amounts from integer cents', () => {
      expect(formatUsdCents(0)).toBe('$0.00');
      expect(formatUsdCents(5)).toBe('$0.05');
      expect(formatUsdCents(100)).toBe('$1.00');
      expect(formatUsdCents(150)).toBe('$1.50');
      expect(formatUsdCents(-225)).toBe('-$2.25');
      expect(formatUsdCents(123456)).toBe('$1,234.56');
    });

    it('rounds fractional numeric inputs safely to nearest integer cent', () => {
      expect(formatUsdCents(149.6)).toBe('$1.50');
      expect(formatUsdCents(-0.4)).toBe('$0.00');
    });
  });

  describe('interpolateCents', () => {
    it('returns start cents at t=0, end cents at t=1, and monotonically eased values in between', () => {
      expect(interpolateCents(100, 150, 0)).toBe(100);
      expect(interpolateCents(100, 150, 1)).toBe(150);

      const quarter = interpolateCents(100, 200, 0.25);
      const half = interpolateCents(100, 200, 0.5);
      const threeQuarter = interpolateCents(100, 200, 0.75);

      // Ease-out cubic: progresses quickly early, decelerates near the target
      expect(quarter).toBeGreaterThan(150);
      expect(half).toBeGreaterThan(quarter);
      expect(threeQuarter).toBeGreaterThan(half);
      expect(threeQuarter).toBeLessThan(200);
    });

    it('handles downward count interpolation as well as upward', () => {
      expect(interpolateCents(500, 200, 0)).toBe(500);
      expect(interpolateCents(500, 200, 0.5)).toBeLessThan(350);
      expect(interpolateCents(500, 200, 1)).toBe(200);
    });

    it('jumps immediately to target cents when reducedMotion is enabled', () => {
      expect(interpolateCents(100, 150, 0, { reducedMotion: true })).toBe(150);
      expect(interpolateCents(100, 150, 0.25, { reducedMotion: true })).toBe(150);
    });

    it('clamps out-of-range progress values cleanly', () => {
      expect(interpolateCents(100, 150, -0.5)).toBe(100);
      expect(interpolateCents(100, 150, 1.5)).toBe(150);
    });
  });

  describe('computeCountUpDurationMs', () => {
    it('returns 0 when values are identical or reducedMotion is active', () => {
      expect(computeCountUpDurationMs(100, 100)).toBe(0);
      expect(computeCountUpDurationMs(100, 500, { reducedMotion: true })).toBe(0);
    });

    it('scales duration smoothly within bounds for small and large cent deltas', () => {
      const small = computeCountUpDurationMs(100, 125);
      const large = computeCountUpDurationMs(100, 2500);

      expect(small).toBeGreaterThanOrEqual(350);
      expect(large).toBeGreaterThan(small);
      expect(large).toBeLessThanOrEqual(900);
    });
  });
});
