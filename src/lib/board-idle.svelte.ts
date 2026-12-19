import {
  BOARD_IDLE_RETURN_MS,
  BOARD_PARENT_IDLE_TIMEOUT_MS,
  boardIdleTimeoutMs
} from './board-idle-timeout';

export { BOARD_IDLE_RETURN_MS, BOARD_PARENT_IDLE_TIMEOUT_MS, boardIdleTimeoutMs };
export const BOARD_PARENT_IDLE_RETURN_MS = BOARD_PARENT_IDLE_TIMEOUT_MS;
export const BOARD_IDLE_RETRY_INITIAL_MS = 5 * 1000;
export const BOARD_ACTIVITY_REFRESH_MS = 60 * 1000;

export function getBoardIdleTimeoutMs(isParentUnlocked: boolean): number {
  return boardIdleTimeoutMs(isParentUnlocked);
}

export interface BoardIdleTargetLike {
  addEventListener(type: string, listener: () => void, options?: AddEventListenerOptions): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface StartBoardIdleTimerOptions {
  onIdle: () => void | boolean | Promise<void | boolean>;
  onActivity?: () => void | Promise<void>;
  timeoutMs?: number;
  initialRetryMs?: number;
  activityRefreshMs?: number;
  now?: () => number;
  target?: BoardIdleTargetLike;
}

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll'] as const;

export function startBoardIdleTimer(options: StartBoardIdleTimerOptions): () => void {
  const target = options.target ?? (typeof window !== 'undefined' ? window : null);
  const timeoutMs = options.timeoutMs ?? BOARD_IDLE_RETURN_MS;
  const initialRetryMs = Math.min(options.initialRetryMs ?? BOARD_IDLE_RETRY_INITIAL_MS, timeoutMs);
  const activityRefreshMs = options.activityRefreshMs ?? BOARD_ACTIVITY_REFRESH_MS;
  const getNow = options.now ?? (() => Date.now());

  let stopped = false;
  let inFlight = false;
  let activityRefreshInFlight = false;
  let lastActivityRefreshAt = getNow();
  let activityDuringCall = false;
  let retryDelayMs = initialRetryMs;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clearPending(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  async function triggerIdle(): Promise<void> {
    if (stopped || inFlight) {
      return;
    }

    inFlight = true;
    activityDuringCall = false;
    let succeeded = true;

    try {
      const result = await options.onIdle();
      if (result === false) {
        succeeded = false;
      }
    } catch {
      succeeded = false;
    } finally {
      inFlight = false;
    }

    if (stopped) {
      return;
    }

    if (activityDuringCall) {
      retryDelayMs = initialRetryMs;
      schedule(timeoutMs);
      return;
    }

    if (!succeeded) {
      const nextDelay = retryDelayMs;
      retryDelayMs = Math.min(retryDelayMs * 2, timeoutMs);
      schedule(nextDelay);
    }
  }

  function schedule(delayMs: number): void {
    clearPending();
    if (stopped) {
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      if (!stopped) {
        void triggerIdle();
      }
    }, delayMs);
  }

  function maybeRefreshActivity(): void {
    if (!options.onActivity || stopped || activityRefreshInFlight) {
      return;
    }
    const nowMs = getNow();
    if (nowMs - lastActivityRefreshAt < activityRefreshMs) {
      return;
    }
    activityRefreshInFlight = true;
    lastActivityRefreshAt = nowMs;
    Promise.resolve(options.onActivity())
      .catch(() => {
        // Ignore transient activity refresh errors; next activity window will retry.
      })
      .finally(() => {
        activityRefreshInFlight = false;
      });
  }

  const handleActivity = () => {
    retryDelayMs = initialRetryMs;
    maybeRefreshActivity();
    if (inFlight) {
      activityDuringCall = true;
      return;
    }
    schedule(timeoutMs);
  };

  for (const eventName of ACTIVITY_EVENTS) {
    target?.addEventListener(eventName, handleActivity, { passive: true });
  }

  schedule(timeoutMs);

  return () => {
    if (stopped) {
      return;
    }
    stopped = true;
    clearPending();
    for (const eventName of ACTIVITY_EVENTS) {
      target?.removeEventListener(eventName, handleActivity);
    }
  };
}
