export const BOARD_IDLE_RETURN_MS = 2 * 60 * 1000;

export interface BoardIdleTargetLike {
  addEventListener(type: string, listener: () => void, options?: AddEventListenerOptions): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface StartBoardIdleTimerOptions {
  onIdle: () => void | Promise<void>;
  timeoutMs?: number;
  target?: BoardIdleTargetLike;
}

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll'] as const;

export function startBoardIdleTimer(options: StartBoardIdleTimerOptions): () => void {
  const target = options.target ?? (typeof window !== 'undefined' ? window : null);
  const timeoutMs = options.timeoutMs ?? BOARD_IDLE_RETURN_MS;

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clearPending(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function schedule(): void {
    clearPending();
    if (stopped) {
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      if (!stopped) {
        void options.onIdle();
      }
    }, timeoutMs);
  }

  const handleActivity = () => {
    schedule();
  };

  for (const eventName of ACTIVITY_EVENTS) {
    target?.addEventListener(eventName, handleActivity, { passive: true });
  }

  schedule();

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
