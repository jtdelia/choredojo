export const LIVE_UPDATE_POLL_INTERVAL_MS = 30_000;

export interface LiveUpdatesPageShowEventLike {
  readonly persisted?: boolean;
}

export interface LiveUpdatesWindowLike {
  addEventListener(type: string, listener: (event?: LiveUpdatesPageShowEventLike) => void): void;
  removeEventListener(type: string, listener: (event?: LiveUpdatesPageShowEventLike) => void): void;
}

export interface LiveUpdatesDocumentLike {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface StartLiveUpdatesOptions {
  initialRev: number | null;
  invalidateAll: () => Promise<void> | void;
  fetchFn?: typeof fetch;
  windowObj?: LiveUpdatesWindowLike;
  documentObj?: LiveUpdatesDocumentLike;
  intervalMs?: number;
}

export interface LiveUpdatesController {
  updateKnownRev(rev: number | null): void;
  stop(): void;
}

export function startLiveUpdates(options: StartLiveUpdatesOptions): LiveUpdatesController {
  const win = options.windowObj ?? (typeof window !== 'undefined' ? window : null);
  const doc = options.documentObj ?? (typeof document !== 'undefined' ? document : null);
  const fetchFn = options.fetchFn ?? fetch;
  const intervalMs = options.intervalMs ?? LIVE_UPDATE_POLL_INTERVAL_MS;

  let lastKnownRev: number | null = options.initialRev;
  let stopped = false;
  let reloading = false;
  let polling = false;

  async function triggerReload(): Promise<void> {
    if (stopped || reloading) {
      return;
    }
    reloading = true;
    try {
      await options.invalidateAll();
    } catch {
      // Ignore transient navigation/invalidation failures; next focus/poll will retry.
    } finally {
      reloading = false;
    }
  }

  async function pollRevision(): Promise<void> {
    if (stopped || polling || (doc && doc.visibilityState !== 'visible')) {
      return;
    }
    polling = true;
    try {
      const response = await fetchFn('/api/rev', {
        method: 'GET',
        cache: 'no-store',
        headers: { accept: 'application/json' }
      });

      if (stopped) {
        return;
      }

      if (response.status === 401) {
        await triggerReload();
        return;
      }

      if (!response.ok) {
        return;
      }

      const data = (await response.json()) as { rev?: unknown };
      if (typeof data.rev !== 'number' || !Number.isFinite(data.rev)) {
        return;
      }

      if (lastKnownRev !== null && data.rev !== lastKnownRev) {
        lastKnownRev = data.rev;
        await triggerReload();
      } else {
        lastKnownRev = data.rev;
      }
    } catch {
      // Offline or transient network error; skip quietly until next poll or focus.
    } finally {
      polling = false;
    }
  }

  const handleFocus = () => {
    void triggerReload();
  };

  const handlePageShow = (event?: LiveUpdatesPageShowEventLike) => {
    if (event?.persisted) {
      void triggerReload();
    }
  };

  const handleVisibilityChange = () => {
    if (doc && doc.visibilityState === 'visible') {
      void triggerReload();
    }
  };

  win?.addEventListener('focus', handleFocus);
  win?.addEventListener('pageshow', handlePageShow);
  doc?.addEventListener('visibilitychange', handleVisibilityChange);

  const timer = setInterval(() => {
    void pollRevision();
  }, intervalMs);

  return {
    updateKnownRev(rev: number | null) {
      if (typeof rev === 'number' && Number.isFinite(rev)) {
        lastKnownRev = rev;
      }
    },
    stop() {
      if (stopped) {
        return;
      }
      stopped = true;
      clearInterval(timer);
      win?.removeEventListener('focus', handleFocus);
      win?.removeEventListener('pageshow', handlePageShow);
      doc?.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
}
