import { describe, expect, it } from 'vitest';
import {
  classifySwipeAxis,
  computeSwipeOffset,
  computeSwipeProgress,
  resolveSwipeDecision
} from './swipe-math';

describe('swipe-math', () => {
  describe('classifySwipeAxis', () => {
    it('stays undecided for small pointer jitter below lock distance', () => {
      expect(classifySwipeAxis(4, 3)).toBe('undecided');
      expect(classifySwipeAxis(-6, 5)).toBe('undecided');
    });

    it('locks horizontal when horizontal movement dominates past lock distance', () => {
      expect(classifySwipeAxis(14, 4)).toBe('horizontal');
      expect(classifySwipeAxis(-16, 6)).toBe('horizontal');
    });

    it('locks vertical when vertical scrolling dominates past lock distance', () => {
      expect(classifySwipeAxis(4, 15)).toBe('vertical');
      expect(classifySwipeAxis(-5, -18)).toBe('vertical');
    });
  });

  describe('computeSwipeOffset', () => {
    it('blocks movement in disabled directions', () => {
      expect(computeSwipeOffset(-60, { canSwipeRight: true, canSwipeLeft: false })).toBe(0);
      expect(computeSwipeOffset(60, { canSwipeRight: false, canSwipeLeft: true })).toBe(0);
      expect(computeSwipeOffset(50, { canSwipeRight: false, canSwipeLeft: false })).toBe(0);
    });

    it('tracks 1:1 up to maxTravelPx and applies rubber-band damping beyond it', () => {
      const config = { canSwipeRight: true, canSwipeLeft: true, maxTravelPx: 120 };
      expect(computeSwipeOffset(80, config)).toBe(80);
      expect(computeSwipeOffset(-80, config)).toBe(-80);

      const dampedRight = computeSwipeOffset(200, config);
      expect(dampedRight).toBeGreaterThan(120);
      expect(dampedRight).toBeLessThan(160);

      const dampedLeft = computeSwipeOffset(-200, config);
      expect(dampedLeft).toBeLessThan(-120);
      expect(dampedLeft).toBeGreaterThan(-160);
    });
  });

  describe('computeSwipeProgress', () => {
    it('maps displacement magnitude to 0..1 progress relative to threshold', () => {
      expect(computeSwipeProgress(0, 80)).toBe(0);
      expect(computeSwipeProgress(40, 80)).toBe(0.5);
      expect(computeSwipeProgress(-80, 80)).toBe(1);
      expect(computeSwipeProgress(160, 80)).toBe(1);
    });
  });

  describe('resolveSwipeDecision', () => {
    const bothEnabled = {
      canSwipeRight: true,
      canSwipeLeft: true,
      thresholdPx: 84,
      velocityThresholdPxPerMs: 0.6
    };

    it('returns none when released before threshold with low velocity', () => {
      expect(resolveSwipeDecision(40, 0.1, bothEnabled)).toEqual({ kind: 'none' });
      expect(resolveSwipeDecision(-40, -0.1, bothEnabled)).toEqual({ kind: 'none' });
    });

    it('triggers right or left when crossing distance threshold', () => {
      expect(resolveSwipeDecision(84, 0, bothEnabled)).toEqual({
        kind: 'trigger',
        direction: 'right'
      });
      expect(resolveSwipeDecision(-90, 0, bothEnabled)).toEqual({
        kind: 'trigger',
        direction: 'left'
      });
    });

    it('triggers on a fast intentional flick past minimum flick distance', () => {
      expect(resolveSwipeDecision(36, 0.8, bothEnabled)).toEqual({
        kind: 'trigger',
        direction: 'right'
      });
      expect(resolveSwipeDecision(-36, -0.8, bothEnabled)).toEqual({
        kind: 'trigger',
        direction: 'left'
      });
      // Tiny accidental tap with noisy velocity does not trigger
      expect(resolveSwipeDecision(8, 1.2, bothEnabled)).toEqual({ kind: 'none' });
    });

    it('never triggers a disabled direction', () => {
      expect(
        resolveSwipeDecision(-100, -1.0, {
          canSwipeRight: true,
          canSwipeLeft: false,
          thresholdPx: 84
        })
      ).toEqual({ kind: 'none' });

      expect(
        resolveSwipeDecision(100, 1.0, {
          canSwipeRight: false,
          canSwipeLeft: true,
          thresholdPx: 84
        })
      ).toEqual({ kind: 'none' });
    });
  });
});
