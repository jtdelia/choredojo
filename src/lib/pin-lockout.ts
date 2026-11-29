import type { ClientPinLockout } from './types';

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

export function formatLockoutMinutes(remainingMs: number): number {
  return Math.max(1, Math.ceil(remainingMs / 60_000));
}

export function getLivePinLockoutRemainingMs(
  status: ClientPinLockout | null | undefined,
  nowMs: number
): number {
  if (!status || !status.locked || status.reason !== 'temporary') {
    return 0;
  }

  const lockedUntilMs = Date.parse(status.lockedUntil);
  if (Number.isFinite(lockedUntilMs)) {
    return Math.max(0, lockedUntilMs - nowMs);
  }

  return Math.max(0, status.remainingMs);
}

export function isPinLockoutActiveAt(
  status: ClientPinLockout | null | undefined,
  nowMs: number
): boolean {
  if (!status || !status.locked) {
    return false;
  }

  switch (status.reason) {
    case 'permanent':
      return true;
    case 'temporary':
      return getLivePinLockoutRemainingMs(status, nowMs) > 0;
    default:
      return assertNever(status);
  }
}

export function formatPinLockoutMessage(
  status: Extract<ClientPinLockout, { locked: true }>,
  overrideRemainingMs?: number
): string {
  switch (status.reason) {
    case 'permanent':
      return 'This profile is locked after too many wrong PIN attempts. Ask a parent to reset the PIN in Family settings.';
    case 'temporary': {
      const minutes = formatLockoutMinutes(overrideRemainingMs ?? status.remainingMs);
      return `Too many wrong PIN attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
    }
    default:
      return assertNever(status);
  }
}
