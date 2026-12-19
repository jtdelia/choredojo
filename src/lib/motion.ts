export const DEFAULT_CHECK_HAPTIC_MS = 12;

export interface MatchMediaHost {
  matchMedia?: (query: string) => { matches: boolean };
}

export interface VibrateHost {
  vibrate?: (pattern: number | number[]) => boolean;
}

export interface ViewTransitionDocument {
  startViewTransition?: (updateCallback: () => Promise<void> | void) => unknown;
}

export interface MotionDeps {
  readonly window?: MatchMediaHost | null;
  readonly navigator?: VibrateHost | null;
  readonly document?: ViewTransitionDocument | null;
}

function resolveWindow(override?: MatchMediaHost | null): MatchMediaHost | null {
  if (override !== undefined) {
    return override;
  }
  return typeof window === 'undefined' ? null : window;
}

function resolveNavigator(override?: VibrateHost | null): VibrateHost | null {
  if (override !== undefined) {
    return override;
  }
  return typeof navigator === 'undefined' ? null : navigator;
}

function resolveDocument(override?: ViewTransitionDocument | null): ViewTransitionDocument | null {
  if (override !== undefined) {
    return override;
  }
  return typeof document === 'undefined' ? null : (document as ViewTransitionDocument);
}

export function prefersReducedMotion(win?: MatchMediaHost | null): boolean {
  const host = resolveWindow(win);
  if (!host || typeof host.matchMedia !== 'function') {
    return false;
  }
  return host.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function triggerCheckHaptic(
  durationMs: number = DEFAULT_CHECK_HAPTIC_MS,
  deps?: Pick<MotionDeps, 'window' | 'navigator'>
): boolean {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return false;
  }
  if (prefersReducedMotion(deps?.window)) {
    return false;
  }
  const nav = resolveNavigator(deps?.navigator);
  if (!nav || typeof nav.vibrate !== 'function') {
    return false;
  }
  try {
    return Boolean(nav.vibrate(durationMs));
  } catch {
    return false;
  }
}

export function shouldStartViewTransition(
  doc?: ViewTransitionDocument | null,
  win?: MatchMediaHost | null
): boolean {
  if (prefersReducedMotion(win)) {
    return false;
  }
  const targetDoc = resolveDocument(doc);
  return Boolean(targetDoc && typeof targetDoc.startViewTransition === 'function');
}

export function runViewTransition(
  navigationComplete: Promise<void>,
  deps?: Pick<MotionDeps, 'document' | 'window'>
): Promise<void> | undefined {
  const targetDoc = resolveDocument(deps?.document);
  if (!shouldStartViewTransition(targetDoc, deps?.window) || !targetDoc?.startViewTransition) {
    return undefined;
  }

  return new Promise<void>((resolve) => {
    try {
      targetDoc.startViewTransition?.(async () => {
        resolve();
        await navigationComplete;
      });
    } catch {
      resolve();
    }
  });
}
