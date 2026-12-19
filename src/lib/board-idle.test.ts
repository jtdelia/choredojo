import { boardIdleTimeoutMs, BOARD_PARENT_IDLE_TIMEOUT_MS } from './board-idle-timeout';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOARD_ACTIVITY_REFRESH_MS,
  BOARD_IDLE_RETRY_INITIAL_MS,
  BOARD_IDLE_RETURN_MS,
  BOARD_PARENT_IDLE_RETURN_MS,
  getBoardIdleTimeoutMs,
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

  it('chooses five minutes for unlocked parents and two minutes for kids', () => {
    expect(boardIdleTimeoutMs(true)).toBe(5 * 60 * 1000);
    expect(boardIdleTimeoutMs(false)).toBe(2 * 60 * 1000);
  });

  it('keeps an active parent unlocked through touch refreshes and cancels after server lock', async () => {
    const fake = createFakeTarget();
    const onIdle = vi.fn();
    let parentUnlocked = true;
    const onActivity = vi.fn(() => {
      if (!parentUnlocked) stop();
    });
    const stop = startBoardIdleTimer({
      timeoutMs: boardIdleTimeoutMs(true),
      onIdle,
      onActivity,
      target: fake.target
    });
    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETURN_MS);
    expect(onIdle).not.toHaveBeenCalled();
    for (let i = 0; i < 6; i += 1) {
      fake.emit('pointerdown');
      await vi.advanceTimersByTimeAsync(BOARD_ACTIVITY_REFRESH_MS);
    }
    expect(onActivity).toHaveBeenCalledTimes(6);
    expect(onIdle).not.toHaveBeenCalled();
    parentUnlocked = false;
    fake.emit('keydown');
    await vi.advanceTimersByTimeAsync(BOARD_PARENT_IDLE_TIMEOUT_MS);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it('locks an inactive parent after five minutes', async () => {
    const onIdle = vi.fn();
    const stop = startBoardIdleTimer({ onIdle, timeoutMs: boardIdleTimeoutMs(true) });
    await vi.advanceTimersByTimeAsync(BOARD_PARENT_IDLE_TIMEOUT_MS - 1);
    expect(onIdle).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onIdle).toHaveBeenCalledTimes(1);
    stop();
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

  it('propagates real user activity to onActivity at most once per activityRefreshMs', async () => {
    const fake = createFakeTarget();
    const onIdle = vi.fn();
    const onActivity = vi.fn();

    const stop = startBoardIdleTimer({
      onIdle,
      onActivity,
      target: fake.target
    });

    // Immediate burst before throttle window elapses does not spam server
    fake.emit('pointerdown');
    fake.emit('scroll');
    expect(onActivity).not.toHaveBeenCalled();

    // After 60s throttle window, user activity sends exactly one bounded refresh
    await vi.advanceTimersByTimeAsync(BOARD_ACTIVITY_REFRESH_MS);
    fake.emit('scroll');
    fake.emit('keydown');
    fake.emit('pointerdown');
    expect(onActivity).toHaveBeenCalledTimes(1);

    // Another 60s later, next activity sends a second refresh while preventing idle return
    await vi.advanceTimersByTimeAsync(BOARD_ACTIVITY_REFRESH_MS);
    fake.emit('touchstart');
    expect(onActivity).toHaveBeenCalledTimes(2);
    expect(onIdle).not.toHaveBeenCalled();

    stop();
  });

  it('uses 2 minutes for Kid profiles and 5 minutes for Parent unlock on a Family board', async () => {
    expect(BOARD_IDLE_RETURN_MS).toBe(2 * 60 * 1000);
    expect(BOARD_PARENT_IDLE_RETURN_MS).toBe(5 * 60 * 1000);
    expect(getBoardIdleTimeoutMs(false)).toBe(BOARD_IDLE_RETURN_MS);
    expect(getBoardIdleTimeoutMs(true)).toBe(BOARD_PARENT_IDLE_RETURN_MS);

    const fake = createFakeTarget();
    const onIdle = vi.fn();

    const stop = startBoardIdleTimer({
      onIdle,
      timeoutMs: getBoardIdleTimeoutMs(true),
      target: fake.target
    });

    // Still unlocked after 2 minutes (kid timeout) and even 4m59s
    await vi.advanceTimersByTimeAsync(BOARD_IDLE_RETURN_MS);
    expect(onIdle).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(BOARD_PARENT_IDLE_RETURN_MS - BOARD_IDLE_RETURN_MS - 1000);
    expect(onIdle).not.toHaveBeenCalled();

    // Fires at 5 minutes idle
    await vi.advanceTimersByTimeAsync(1000);
    expect(onIdle).toHaveBeenCalledTimes(1);

    stop();
  });
});
