import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LIVE_UPDATE_POLL_INTERVAL_MS,
  startLiveUpdates,
  type LiveUpdatesDocumentLike,
  type LiveUpdatesWindowLike
} from './live-updates.svelte';

function createFakeEnvironment(initialVisibility: DocumentVisibilityState = 'visible') {
  const windowListeners = new Map<string, Set<(event?: { persisted?: boolean }) => void>>();
  const docListeners = new Map<string, Set<() => void>>();

  const win: LiveUpdatesWindowLike = {
    addEventListener(type, listener) {
      let set = windowListeners.get(type);
      if (!set) {
        set = new Set();
        windowListeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener) {
      windowListeners.get(type)?.delete(listener);
    }
  };

  let visibilityState: DocumentVisibilityState = initialVisibility;
  const doc: LiveUpdatesDocumentLike = {
    get visibilityState() {
      return visibilityState;
    },
    addEventListener(type, listener) {
      let set = docListeners.get(type);
      if (!set) {
        set = new Set();
        docListeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener) {
      docListeners.get(type)?.delete(listener);
    }
  };

  return {
    win,
    doc,
    emitFocus() {
      for (const listener of windowListeners.get('focus') ?? []) {
        listener();
      }
    },
    emitPageShow(persisted: boolean) {
      for (const listener of windowListeners.get('pageshow') ?? []) {
        listener({ persisted });
      }
    },
    setVisibility(next: DocumentVisibilityState) {
      visibilityState = next;
      for (const listener of docListeners.get('visibilitychange') ?? []) {
        listener();
      }
    }
  };
}

describe('live updates helper (focus, visibility, and 30s /api/rev polling)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reloads via invalidateAll on focus and when document becomes visible', async () => {
    const env = createFakeEnvironment('visible');
    const invalidateAll = vi.fn(async () => {});
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ rev: 3 }), { status: 200 }));

    const controller = startLiveUpdates({
      initialRev: 3,
      invalidateAll,
      fetchFn,
      windowObj: env.win,
      documentObj: env.doc
    });

    env.emitFocus();
    await vi.runAllTicks();
    expect(invalidateAll).toHaveBeenCalledTimes(1);

    env.setVisibility('hidden');
    await vi.runAllTicks();
    expect(invalidateAll).toHaveBeenCalledTimes(1);

    env.setVisibility('visible');
    await vi.runAllTicks();
    expect(invalidateAll).toHaveBeenCalledTimes(2);

    controller.stop();
  });

  it('polls /api/rev every 30s while visible and reloads only when rev changes', async () => {
    const env = createFakeEnvironment('visible');
    const invalidateAll = vi.fn(async () => {});
    let serverRev = 5;
    const fetchFn = vi.fn(
      async () => new Response(JSON.stringify({ rev: serverRev }), { status: 200 })
    );

    const controller = startLiveUpdates({
      initialRev: 5,
      invalidateAll,
      fetchFn,
      windowObj: env.win,
      documentObj: env.doc
    });

    // First 30s tick: rev unchanged -> no invalidateAll
    await vi.advanceTimersByTimeAsync(LIVE_UPDATE_POLL_INTERVAL_MS);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(invalidateAll).not.toHaveBeenCalled();

    // Hidden tab: no polling
    env.setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(LIVE_UPDATE_POLL_INTERVAL_MS * 2);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Return to visible (triggers immediate focus/visibility reload), then server rev bumps
    env.setVisibility('visible');
    expect(invalidateAll).toHaveBeenCalledTimes(1);
    serverRev = 6;

    await vi.advanceTimersByTimeAsync(LIVE_UPDATE_POLL_INTERVAL_MS);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(invalidateAll).toHaveBeenCalledTimes(2);

    // Next poll with same rev 6 does NOT reload again
    await vi.advanceTimersByTimeAsync(LIVE_UPDATE_POLL_INTERVAL_MS);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(invalidateAll).toHaveBeenCalledTimes(2);

    controller.stop();

    // Stopped controller no longer polls or reloads
    serverRev = 7;
    await vi.advanceTimersByTimeAsync(LIVE_UPDATE_POLL_INTERVAL_MS);
    env.emitFocus();
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(invalidateAll).toHaveBeenCalledTimes(2);
  });

  it('triggers invalidateAll when /api/rev returns 401 so revoked sessions redirect', async () => {
    const env = createFakeEnvironment('visible');
    const invalidateAll = vi.fn(async () => {});
    const fetchFn = vi.fn(
      async () => new Response(JSON.stringify({ error: 'nope' }), { status: 401 })
    );

    const controller = startLiveUpdates({
      initialRev: 5,
      invalidateAll,
      fetchFn,
      windowObj: env.win,
      documentObj: env.doc
    });

    await vi.advanceTimersByTimeAsync(LIVE_UPDATE_POLL_INTERVAL_MS);
    expect(invalidateAll).toHaveBeenCalledTimes(1);

    controller.stop();
  });

  it('reloads on BFCache pageshow restore in standalone PWA mode and polls /api/rev with cache no-store', async () => {
    const env = createFakeEnvironment('visible');
    const invalidateAll = vi.fn(async () => {});
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ rev: 5 }), { status: 200 }));

    const controller = startLiveUpdates({
      initialRev: 5,
      invalidateAll,
      fetchFn,
      windowObj: env.win,
      documentObj: env.doc
    });

    env.emitPageShow(false);
    await vi.runAllTicks();
    expect(invalidateAll).not.toHaveBeenCalled();

    env.emitPageShow(true);
    await vi.runAllTicks();
    expect(invalidateAll).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(LIVE_UPDATE_POLL_INTERVAL_MS);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/rev',
      expect.objectContaining({ method: 'GET', cache: 'no-store' })
    );

    controller.stop();
  });
});
