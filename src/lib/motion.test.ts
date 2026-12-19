import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CHECK_HAPTIC_MS,
  prefersReducedMotion,
  runViewTransition,
  shouldStartViewTransition,
  triggerCheckHaptic,
  type MatchMediaHost,
  type VibrateHost,
  type ViewTransitionDocument
} from './motion';

function mockWindow(reduced: boolean): MatchMediaHost {
  return {
    matchMedia: vi.fn((query: string) => ({
      matches: reduced && query === '(prefers-reduced-motion: reduce)'
    }))
  };
}

describe('motion and haptics helpers (src/lib/motion.ts)', () => {
  describe('prefersReducedMotion', () => {
    it('detects prefers-reduced-motion: reduce via matchMedia', () => {
      const reducedWin = mockWindow(true);
      const fullWin = mockWindow(false);

      expect(prefersReducedMotion(reducedWin)).toBe(true);
      expect(prefersReducedMotion(fullWin)).toBe(false);
    });

    it('returns false safely when window or matchMedia is unavailable', () => {
      expect(prefersReducedMotion(null)).toBe(false);
      expect(prefersReducedMotion({})).toBe(false);
    });
  });

  describe('triggerCheckHaptic', () => {
    it('vibrates with default 12ms pulse when supported and reduced motion is off', () => {
      const vibrate = vi.fn(() => true);
      const nav: VibrateHost = { vibrate };

      expect(triggerCheckHaptic(undefined, { window: mockWindow(false), navigator: nav })).toBe(
        true
      );
      expect(vibrate).toHaveBeenCalledTimes(1);
      expect(vibrate).toHaveBeenCalledWith(DEFAULT_CHECK_HAPTIC_MS);
      expect(DEFAULT_CHECK_HAPTIC_MS).toBe(12);
    });

    it('supports a custom vibration duration', () => {
      const vibrate = vi.fn(() => true);
      const nav: VibrateHost = { vibrate };

      expect(triggerCheckHaptic(20, { window: mockWindow(false), navigator: nav })).toBe(true);
      expect(vibrate).toHaveBeenCalledWith(20);
    });

    it('does not vibrate when prefers-reduced-motion: reduce is active', () => {
      const vibrate = vi.fn(() => true);
      const nav: VibrateHost = { vibrate };

      expect(triggerCheckHaptic(12, { window: mockWindow(true), navigator: nav })).toBe(false);
      expect(vibrate).not.toHaveBeenCalled();
    });

    it('no-ops safely when navigator.vibrate is absent or throws', () => {
      expect(triggerCheckHaptic(12, { window: mockWindow(false), navigator: null })).toBe(false);
      expect(triggerCheckHaptic(12, { window: mockWindow(false), navigator: {} })).toBe(false);

      const throwingNav: VibrateHost = {
        vibrate: vi.fn(() => {
          throw new Error('Blocked by user gesture policy');
        })
      };
      expect(triggerCheckHaptic(12, { window: mockWindow(false), navigator: throwingNav })).toBe(
        false
      );
    });
  });

  describe('shouldStartViewTransition', () => {
    it('returns true only when startViewTransition exists and reduced motion is off', () => {
      const supportedDoc: ViewTransitionDocument = {
        startViewTransition: vi.fn()
      };

      expect(shouldStartViewTransition(supportedDoc, mockWindow(false))).toBe(true);
      expect(shouldStartViewTransition(supportedDoc, mockWindow(true))).toBe(false);
      expect(shouldStartViewTransition({}, mockWindow(false))).toBe(false);
      expect(shouldStartViewTransition(null, mockWindow(false))).toBe(false);
    });
  });

  describe('runViewTransition', () => {
    it('skips view transition when unsupported or reduced motion is preferred', () => {
      const startViewTransition = vi.fn();
      const doc: ViewTransitionDocument = { startViewTransition };

      expect(
        runViewTransition(Promise.resolve(), { document: doc, window: mockWindow(true) })
      ).toBeUndefined();
      expect(startViewTransition).not.toHaveBeenCalled();

      expect(
        runViewTransition(Promise.resolve(), { document: {}, window: mockWindow(false) })
      ).toBeUndefined();
    });

    it('bridges startViewTransition callback with SvelteKit navigation.complete', async () => {
      let resolveNavigation!: () => void;
      const navigationComplete = new Promise<void>((resolve) => {
        resolveNavigation = resolve;
      });

      let callbackCompleted = false;
      let callbackPromise: Promise<void> | undefined;

      const startViewTransition = vi.fn((cb: () => Promise<void> | void) => {
        callbackPromise = Promise.resolve(cb()).then(() => {
          callbackCompleted = true;
        });
      });

      const doc: ViewTransitionDocument = { startViewTransition };
      const transitionStartPromise = runViewTransition(navigationComplete, {
        document: doc,
        window: mockWindow(false)
      });

      expect(transitionStartPromise).toBeInstanceOf(Promise);
      await transitionStartPromise;

      expect(startViewTransition).toHaveBeenCalledTimes(1);
      expect(callbackCompleted).toBe(false);

      resolveNavigation();
      await callbackPromise;
      expect(callbackCompleted).toBe(true);
    });

    it('resolves without hanging if startViewTransition throws synchronously', async () => {
      const doc: ViewTransitionDocument = {
        startViewTransition: vi.fn(() => {
          throw new Error('Transition skipped');
        })
      };

      await expect(
        runViewTransition(Promise.resolve(), { document: doc, window: mockWindow(false) })
      ).resolves.toBeUndefined();
    });
  });
});
