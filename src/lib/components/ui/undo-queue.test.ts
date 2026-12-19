import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_UNDO_DURATION_MS,
  createUndoQueue,
  type UndoCommitContext,
  type UndoDocumentLike,
  type UndoWindowLike
} from './undo-queue.svelte';

function createFakeLifecycle(initialVisibility: DocumentVisibilityState = 'visible') {
  const winListeners = new Map<string, Set<() => void>>();
  const docListeners = new Map<string, Set<() => void>>();

  const win: UndoWindowLike = {
    addEventListener(type, listener) {
      let set = winListeners.get(type);
      if (!set) {
        set = new Set();
        winListeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener) {
      winListeners.get(type)?.delete(listener);
    }
  };

  let visibilityState: DocumentVisibilityState = initialVisibility;
  const doc: UndoDocumentLike = {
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
    emitPageHide() {
      for (const listener of winListeners.get('pagehide') ?? []) {
        listener();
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

describe('undo-queue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('commits automatically after the 5-second timeout and clears the toast', async () => {
    const env = createFakeLifecycle();
    const queue = createUndoQueue({ windowObj: env.win, documentObj: env.doc });
    const commit = vi.fn<(ctx: UndoCommitContext) => Promise<void>>(async () => {});
    const onUndo = vi.fn();

    const id = queue.enqueue({
      label: 'Approved Brush teeth ($0.50)',
      commit,
      onUndo
    });

    expect(queue.pending).toHaveLength(1);
    expect(queue.active?.id).toBe(id);
    expect(queue.active?.durationMs).toBe(DEFAULT_UNDO_DURATION_MS);

    await vi.advanceTimersByTimeAsync(DEFAULT_UNDO_DURATION_MS - 1);
    expect(commit).not.toHaveBeenCalled();
    expect(queue.pending).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith({ reason: 'timeout', keepalive: false });
    expect(onUndo).not.toHaveBeenCalled();
    expect(queue.pending).toHaveLength(0);
    expect(queue.active).toBeNull();

    // Undoing after commit is a safe no-op
    expect(queue.undo(id)).toBe(false);
    expect(onUndo).not.toHaveBeenCalled();

    queue.destroy();
  });

  it('cancels with zero server writes when undone within 5 seconds', async () => {
    const env = createFakeLifecycle();
    const queue = createUndoQueue({ windowObj: env.win, documentObj: env.doc });
    const commit = vi.fn(async () => {});
    const onUndo = vi.fn();

    const id = queue.enqueue({
      label: 'Sent back Make bed',
      commit,
      onUndo
    });

    await vi.advanceTimersByTimeAsync(2_000);
    expect(queue.undo(id)).toBe(true);
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(queue.pending).toHaveLength(0);
    expect(queue.active).toBeNull();

    // Advancing past the original deadline must never commit
    await vi.advanceTimersByTimeAsync(10_000);
    expect(commit).not.toHaveBeenCalled();

    queue.destroy();
  });

  it('supports multiple queued items and undoes the latest active item by default', async () => {
    const env = createFakeLifecycle();
    const queue = createUndoQueue({ windowObj: env.win, documentObj: env.doc });
    const commitA = vi.fn(async () => {});
    const commitB = vi.fn(async () => {});
    const undoA = vi.fn();
    const undoB = vi.fn();

    const idA = queue.enqueue({ label: 'Approved Chore A', commit: commitA, onUndo: undoA });
    await vi.advanceTimersByTimeAsync(1_000);
    const idB = queue.enqueue({ label: 'Approved Chore B', commit: commitB, onUndo: undoB });

    expect(queue.pending).toHaveLength(2);
    expect(queue.active?.id).toBe(idB);

    // Undo without id cancels the active (latest) item B
    expect(queue.undo()).toBe(true);
    expect(undoB).toHaveBeenCalledTimes(1);
    expect(undoA).not.toHaveBeenCalled();
    expect(queue.pending).toHaveLength(1);
    expect(queue.active?.id).toBe(idA);

    // Remaining 4s elapses -> A commits, B never commits
    await vi.advanceTimersByTimeAsync(4_000);
    expect(commitA).toHaveBeenCalledTimes(1);
    expect(commitB).not.toHaveBeenCalled();

    queue.destroy();
  });

  it('flushes all pending commits immediately with keepalive on pagehide without double-committing', async () => {
    const env = createFakeLifecycle();
    const queue = createUndoQueue({ windowObj: env.win, documentObj: env.doc });
    const commitA = vi.fn<(ctx: UndoCommitContext) => Promise<void>>(async () => {});
    const commitB = vi.fn<(ctx: UndoCommitContext) => Promise<void>>(async () => {});

    queue.enqueue({ label: 'Approved A', commit: commitA });
    queue.enqueue({ label: 'Approved B', commit: commitB });

    env.emitPageHide();
    await vi.runAllTicks();

    expect(commitA).toHaveBeenCalledTimes(1);
    expect(commitA).toHaveBeenCalledWith({ reason: 'flush', keepalive: true });
    expect(commitB).toHaveBeenCalledTimes(1);
    expect(commitB).toHaveBeenCalledWith({ reason: 'flush', keepalive: true });
    expect(queue.pending).toHaveLength(0);

    // Advancing past original timeout must never commit a second time
    await vi.advanceTimersByTimeAsync(DEFAULT_UNDO_DURATION_MS * 2);
    expect(commitA).toHaveBeenCalledTimes(1);
    expect(commitB).toHaveBeenCalledTimes(1);

    queue.destroy();
  });

  it('flushes pending commits when document visibility changes to hidden', async () => {
    const env = createFakeLifecycle('visible');
    const queue = createUndoQueue({ windowObj: env.win, documentObj: env.doc });
    const commit = vi.fn<(ctx: UndoCommitContext) => Promise<void>>(async () => {});

    queue.enqueue({ label: 'Approved cash-out', commit });

    // Becoming visible does nothing
    env.setVisibility('visible');
    expect(commit).not.toHaveBeenCalled();

    // Switching away / closing tab hides document -> immediate keepalive flush
    env.setVisibility('hidden');
    await vi.runAllTicks();

    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith({ reason: 'flush', keepalive: true });
    expect(queue.pending).toHaveLength(0);

    queue.destroy();
  });

  it('flushes remaining commits on destroy and stops listening to lifecycle events', async () => {
    const env = createFakeLifecycle();
    const queue = createUndoQueue({ windowObj: env.win, documentObj: env.doc });
    const commit = vi.fn<(ctx: UndoCommitContext) => Promise<void>>(async () => {});

    queue.enqueue({ label: 'Approved request', commit });
    queue.destroy();
    await vi.runAllTicks();

    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith({ reason: 'flush', keepalive: true });
    expect(queue.pending).toHaveLength(0);

    // Subsequent lifecycle events are inert
    env.emitPageHide();
    env.setVisibility('hidden');
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('prevents duplicate enqueue for an already pending id and forwards commit errors to onError', async () => {
    const env = createFakeLifecycle();
    const queue = createUndoQueue({ windowObj: env.win, documentObj: env.doc });
    const boom = new Error('network failed');
    const onError = vi.fn();
    const commitFirst = vi.fn(async () => {
      throw boom;
    });
    const commitSecond = vi.fn(async () => {});

    const id1 = queue.enqueue({
      id: 'completion:123',
      label: 'Approved Chore',
      commit: commitFirst,
      onError
    });
    const id2 = queue.enqueue({
      id: 'completion:123',
      label: 'Approved Chore duplicate',
      commit: commitSecond
    });

    expect(id2).toBe(id1);
    expect(queue.pending).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(DEFAULT_UNDO_DURATION_MS);
    expect(commitFirst).toHaveBeenCalledTimes(1);
    expect(commitSecond).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(boom);

    queue.destroy();
  });

  it('commits a single pending item via commitNow and allows destroy without flushing when opted out', async () => {
    const env = createFakeLifecycle();
    const queue = createUndoQueue({ windowObj: env.win, documentObj: env.doc });
    const commitA = vi.fn<(ctx: UndoCommitContext) => Promise<void>>(async () => {});
    const commitB = vi.fn<(ctx: UndoCommitContext) => Promise<void>>(async () => {});

    const idA = queue.enqueue({ label: 'Item A', commit: commitA });
    queue.enqueue({ label: 'Item B', commit: commitB });

    await queue.commitNow(idA);
    expect(commitA).toHaveBeenCalledTimes(1);
    expect(commitA).toHaveBeenCalledWith({ reason: 'manual', keepalive: false });
    expect(queue.pending).toHaveLength(1);

    queue.destroy({ flush: false });
    await vi.advanceTimersByTimeAsync(DEFAULT_UNDO_DURATION_MS * 2);
    expect(commitB).not.toHaveBeenCalled();
    expect(queue.pending).toHaveLength(0);
  });
});
