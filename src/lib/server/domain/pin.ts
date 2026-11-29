export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 8;

export const PIN_LOCKOUT_FIVE_MIN_ATTEMPTS = 5;
export const PIN_LOCKOUT_ONE_HOUR_ATTEMPTS = 10;
export const PIN_LOCKOUT_PERMANENT_ATTEMPTS = 15;

export const PIN_LOCKOUT_FIVE_MIN_MS = 5 * 60 * 1000;
export const PIN_LOCKOUT_ONE_HOUR_MS = 60 * 60 * 1000;

const PIN_PATTERN = /^[0-9]{4,8}$/;

export interface PinLockoutState {
  pinFails: number;
  pinLockedUntil: string | null;
  pinLockedPermanent: boolean;
}

export type PinLockoutStatus =
  | {
      locked: false;
      attempts: number;
    }
  | {
      locked: true;
      reason: 'temporary';
      attempts: number;
      lockedUntil: string;
      remainingMs: number;
    }
  | {
      locked: true;
      reason: 'permanent';
      attempts: number;
    };

export const INITIAL_PIN_LOCKOUT_STATE: Readonly<PinLockoutState> = Object.freeze({
  pinFails: 0,
  pinLockedUntil: null,
  pinLockedPermanent: false
});

export function isValidPin(pin: string): boolean {
  return typeof pin === 'string' && PIN_PATTERN.test(pin);
}

export function assertValidPin(pin: string): void {
  if (!isValidPin(pin)) {
    throw new RangeError(
      `PIN must be ${PIN_MIN_LENGTH} to ${PIN_MAX_LENGTH} numeric digits (0-9).`
    );
  }
}

export function getPinLockoutStatus(state: PinLockoutState, now: Date): PinLockoutStatus {
  const attempts = Math.max(0, state.pinFails);

  if (state.pinLockedPermanent || attempts >= PIN_LOCKOUT_PERMANENT_ATTEMPTS) {
    return {
      locked: true,
      reason: 'permanent',
      attempts
    };
  }

  if (state.pinLockedUntil) {
    const lockedUntilMs = Date.parse(state.pinLockedUntil);
    if (Number.isFinite(lockedUntilMs)) {
      const remainingMs = lockedUntilMs - now.getTime();
      if (remainingMs > 0) {
        return {
          locked: true,
          reason: 'temporary',
          attempts,
          lockedUntil: state.pinLockedUntil,
          remainingMs
        };
      }
    }
  }

  return {
    locked: false,
    attempts
  };
}

export function recordFailedPinAttempt(state: PinLockoutState, now: Date): PinLockoutState {
  const nextFails = Math.max(0, state.pinFails) + 1;

  if (nextFails >= PIN_LOCKOUT_PERMANENT_ATTEMPTS || state.pinLockedPermanent) {
    return {
      pinFails: nextFails,
      pinLockedUntil: null,
      pinLockedPermanent: true
    };
  }

  if (nextFails === PIN_LOCKOUT_ONE_HOUR_ATTEMPTS) {
    return {
      pinFails: nextFails,
      pinLockedUntil: new Date(now.getTime() + PIN_LOCKOUT_ONE_HOUR_MS).toISOString(),
      pinLockedPermanent: false
    };
  }

  if (nextFails === PIN_LOCKOUT_FIVE_MIN_ATTEMPTS) {
    return {
      pinFails: nextFails,
      pinLockedUntil: new Date(now.getTime() + PIN_LOCKOUT_FIVE_MIN_MS).toISOString(),
      pinLockedPermanent: false
    };
  }

  return {
    pinFails: nextFails,
    pinLockedUntil: null,
    pinLockedPermanent: false
  };
}

export function resetPinLockout(): PinLockoutState {
  return {
    pinFails: 0,
    pinLockedUntil: null,
    pinLockedPermanent: false
  };
}
