import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOARD_IDLE_RETRY_INITIAL_MS,
  BOARD_IDLE_RETURN_MS,
  startBoardIdleTimer,
  type BoardIdleTargetLike
} from './board-idle.svelte';

function createFakeTarget() {
  const listeners = new Map<string, Set<() => void>>();
  const target: BoardIdleTargetLike = {
    addEventListener(type, listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    }
  };
  return {
    target,
    emit(type: string) {
      for (const listener of listeners.get(type) ?? []) {
        listener();
      }
    }
  };
}

describe('board 2-minute idle return timer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fires onIdle after 2 minutes of inactivity and resets on user interaction', async () => {
    const fake = createFakeTarget();
    const onIdle = vi.fn();

    const stop = startBoardIdleTimer({
      onIdle,
      target: fake.target
    });

    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETURN_MS - 10_000);
    expect(onIdle).not.toHaveBeenCalled();

    // User taps -> resets full 2-minute countdown
    fake.emit('pointerdown');
    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETURN_MS - 10_000);
    expect(onIdle).not.toHaveBeenCalled();

    // Remaining 10 seconds elapse -> triggers idle return
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onIdle).toHaveBeenCalledTimes(1);

    stop();
  });

  it('cancels cleanly when stop() is called', async () => {
    const fake = createFakeTarget();
    const onIdle = vi.fn();

    const stop = startBoardIdleTimer({
      onIdle,
      target: fake.target
    });

    stop();
    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETURN_MS * 2);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it('retries cleanly with backoff when onIdle fails transiently and stops once it succeeds', async () => {
    const fake = createFakeTarget();
    let attempt = 0;
    const onIdle = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        return false;
      }
      if (attempt === 2) {
        throw new Error('temporary network outage');
      }
      return true;
    });

    const stop = startBoardIdleTimer({
      onIdle,
      target: fake.target
    });

    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETURN_MS);
    expect(onIdle).toHaveBeenCalledTimes(1);

    // First retry fires after BOARD_IDLE_RETRY_INITIAL_MS (5s)
    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETRY_INITIAL_MS);
    expect(onIdle).toHaveBeenCalledTimes(2);

    // Second retry backs off to 10s and succeeds
    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETRY_INITIAL_MS * 2);
    expect(onIdle).toHaveBeenCalledTimes(3);

    // No further retries after success
    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETURN_MS * 2);
    expect(onIdle).toHaveBeenCalledTimes(3);

    stop();
  });

  it('resets retry backoff back to full idle timeout when user interacts during retry wait', async () => {
    const fake = createFakeTarget();
    const onIdle = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const stop = startBoardIdleTimer({
      onIdle,
      target: fake.target
    });

    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETURN_MS);
    expect(onIdle).toHaveBeenCalledTimes(1);

    // User taps before the 5s retry fires -> cancels retry and resets full 2-min countdown
    fake.emit('pointerdown');
    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETRY_INITIAL_MS * 2);
    expect(onIdle).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETURN_MS);
    expect(onIdle).toHaveBeenCalledTimes(2);

    stop();
  });
});
