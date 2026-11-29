import { SvelteMap } from 'svelte/reactivity';

export const DEFAULT_UNDO_DURATION_MS = 5_000;

export type UndoCommitReason = 'timeout' | 'flush' | 'manual';

export interface UndoCommitContext {
  readonly reason: UndoCommitReason;
  readonly keepalive: boolean;
}

export interface UndoWindowLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface UndoDocumentLike {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface EnqueueUndoActionInput {
  id?: string;
  label: string;
  commit: (context: UndoCommitContext) => void | Promise<void>;
  onUndo?: () => void;
  onError?: (error: unknown) => void;
  durationMs?: number;
}

export interface PendingUndoItem {
  readonly id: string;
  readonly label: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly durationMs: number;
}

export interface CreateUndoQueueOptions {
  defaultDurationMs?: number;
  now?: () => number;
  windowObj?: UndoWindowLike | null;
  documentObj?: UndoDocumentLike | null;
}

export interface DestroyUndoQueueOptions {
  flush?: boolean;
}

export interface UndoQueue {
  readonly pending: readonly PendingUndoItem[];
  readonly active: PendingUndoItem | null;
  enqueue(input: EnqueueUndoActionInput): string;
  undo(id?: string): boolean;
  commitNow(id: string, context?: Partial<UndoCommitContext>): Promise<void>;
  flushAll(
    reason?: Extract<UndoCommitReason, 'flush' | 'manual'>,
    keepalive?: boolean
  ): Promise<void>;
  destroy(options?: DestroyUndoQueueOptions): void;
}

interface InternalUndoEntry {
  readonly item: PendingUndoItem;
  readonly commit: (context: UndoCommitContext) => void | Promise<void>;
  readonly onUndo?: () => void;
  readonly onError?: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

export function createUndoQueue(options: CreateUndoQueueOptions = {}): UndoQueue {
  const defaultDurationMs = Math.max(100, options.defaultDurationMs ?? DEFAULT_UNDO_DURATION_MS);
  const getNow = options.now ?? (() => Date.now());
  const win =
    options.windowObj !== undefined
      ? options.windowObj
      : typeof window !== 'undefined'
        ? window
        : null;
  const doc =
    options.documentObj !== undefined
      ? options.documentObj
      : typeof document !== 'undefined'
        ? document
        : null;

  let sequence = 0;
  let destroyed = false;
  const entries = new SvelteMap<string, InternalUndoEntry>();
  let pendingItems = $state<PendingUndoItem[]>([]);

  function syncPendingItems(): void {
    pendingItems = Array.from(entries.values(), (entry) => entry.item);
  }

  function removeEntry(id: string): InternalUndoEntry | null {
    const entry = entries.get(id);
    if (!entry) {
      return null;
    }

    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entries.delete(id);
    syncPendingItems();
    return entry;
  }

  async function executeCommit(
    entry: InternalUndoEntry,
    context: UndoCommitContext
  ): Promise<void> {
    try {
      await entry.commit(context);
    } catch (error) {
      entry.onError?.(error);
    }
  }

  async function commitNow(id: string, context?: Partial<UndoCommitContext>): Promise<void> {
    const entry = removeEntry(id);
    if (!entry) {
      return;
    }

    const resolvedContext: UndoCommitContext = {
      reason: context?.reason ?? 'manual',
      keepalive: context?.keepalive ?? false
    };

    await executeCommit(entry, resolvedContext);
  }

  function enqueue(input: EnqueueUndoActionInput): string {
    const id = input.id ?? `undo-${++sequence}`;

    if (entries.has(id)) {
      return id;
    }

    const durationMs = Math.max(0, input.durationMs ?? defaultDurationMs);
    const createdAt = getNow();
    const item: PendingUndoItem = {
      id,
      label: input.label,
      createdAt,
      expiresAt: createdAt + durationMs,
      durationMs
    };

    const entry: InternalUndoEntry = {
      item,
      commit: input.commit,
      onUndo: input.onUndo,
      onError: input.onError,
      timer: null
    };

    if (destroyed) {
      void executeCommit(entry, { reason: 'flush', keepalive: true });
      return id;
    }

    entry.timer = setTimeout(() => {
      void commitNow(id, { reason: 'timeout', keepalive: false });
    }, durationMs);

    entries.set(id, entry);
    syncPendingItems();
    return id;
  }

  function undo(id?: string): boolean {
    const targetId = id ?? pendingItems[pendingItems.length - 1]?.id;
    if (!targetId) {
      return false;
    }

    const entry = removeEntry(targetId);
    if (!entry) {
      return false;
    }

    entry.onUndo?.();
    return true;
  }

  async function flushAll(
    reason: Extract<UndoCommitReason, 'flush' | 'manual'> = 'flush',
    keepalive = reason === 'flush'
  ): Promise<void> {
    if (entries.size === 0) {
      return;
    }

    const snapshot = Array.from(entries.values());
    for (const entry of snapshot) {
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
    }
    entries.clear();
    syncPendingItems();

    const context: UndoCommitContext = { reason, keepalive };
    await Promise.all(snapshot.map((entry) => executeCommit(entry, context)));
  }

  const handlePageHide = () => {
    void flushAll('flush', true);
  };

  const handleVisibilityChange = () => {
    if (doc && doc.visibilityState === 'hidden') {
      void flushAll('flush', true);
    }
  };

  win?.addEventListener('pagehide', handlePageHide);
  doc?.addEventListener('visibilitychange', handleVisibilityChange);

  function destroy(destroyOptions: DestroyUndoQueueOptions = {}): void {
    if (destroyed) {
      return;
    }
    destroyed = true;

    win?.removeEventListener('pagehide', handlePageHide);
    doc?.removeEventListener('visibilitychange', handleVisibilityChange);

    if (destroyOptions.flush ?? true) {
      void flushAll('flush', true);
    } else {
      for (const entry of entries.values()) {
        if (entry.timer !== null) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
      }
      entries.clear();
      syncPendingItems();
    }
  }

  return {
    get pending() {
      return pendingItems;
    },
    get active() {
      return pendingItems.length > 0 ? pendingItems[pendingItems.length - 1] : null;
    },
    enqueue,
    undo,
    commitNow,
    flushAll,
    destroy
  };
}
