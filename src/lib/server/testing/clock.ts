import type { Clock } from '$lib/server/domain/clock';

export interface FakeClock extends Clock {
  set(instant: Date | string): void;
  advanceMs(ms: number): void;
}

function toValidDate(instant: Date | string): Date {
  const date = typeof instant === 'string' ? new Date(instant) : new Date(instant.getTime());
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid fake clock instant: ${String(instant)}`);
  }
  return date;
}

export function createFakeClock(initial: Date | string): FakeClock {
  let current = toValidDate(initial);

  return {
    now(): Date {
      return new Date(current.getTime());
    },
    set(instant: Date | string): void {
      current = toValidDate(instant);
    },
    advanceMs(ms: number): void {
      if (!Number.isFinite(ms)) {
        throw new RangeError(`Invalid advanceMs value: ${ms}`);
      }
      current = new Date(current.getTime() + ms);
    }
  };
}
