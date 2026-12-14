import { formatCents } from './money';

export const DEFAULT_VAULT_PCT = 20;
export const VAULT_PCT_MIN = 0;
export const VAULT_PCT_MAX = 100;

export const MIN_CASHOUT_MIN_CENTS = 0;
export const MIN_CASHOUT_MAX_CENTS = 100_000;

export const MANUAL_ADJUSTMENT_MIN_CENTS = 1;
export const MANUAL_ADJUSTMENT_MAX_CENTS = 100_000;

export const ADJUSTMENT_NOTE_MAX_LENGTH = 200;

export type ManualAdjustmentDirection = 'credit' | 'debit';

export interface KidMoneyRulesInput {
  vaultPct: number;
  minCashoutCents: number;
  allowNegative: boolean;
}

export interface ValidatedKidMoneyRules {
  vaultPct: number;
  minCashoutCents: number;
  allowNegative: boolean;
}

export interface ManualAdjustmentInput {
  direction: ManualAdjustmentDirection;
  amountCents: number;
  note: string;
}

export interface ValidatedManualAdjustment {
  direction: ManualAdjustmentDirection;
  amountCents: number;
  signedAmountCents: number;
  note: string;
}

export interface VaultActionInput {
  amountCents: number;
  note?: string;
}

export interface ValidatedVaultAction {
  amountCents: number;
  note?: string;
}

export function validateKidMoneyRulesInput(input: KidMoneyRulesInput): ValidatedKidMoneyRules {
  if (!input || typeof input !== 'object') {
    throw new RangeError('Money rules are required.');
  }

  const { vaultPct, minCashoutCents, allowNegative } = input;

  if (
    typeof vaultPct !== 'number' ||
    !Number.isInteger(vaultPct) ||
    vaultPct < VAULT_PCT_MIN ||
    vaultPct > VAULT_PCT_MAX
  ) {
    throw new RangeError(
      `Vault share must be a whole percentage between ${VAULT_PCT_MIN}% and ${VAULT_PCT_MAX}%.`
    );
  }

  if (typeof minCashoutCents !== 'number' || !Number.isSafeInteger(minCashoutCents)) {
    throw new RangeError('Minimum cash-out must be a whole cent amount.');
  }
  if (minCashoutCents < MIN_CASHOUT_MIN_CENTS) {
    throw new RangeError('Minimum cash-out cannot be negative.');
  }
  if (minCashoutCents > MIN_CASHOUT_MAX_CENTS) {
    throw new RangeError(`Minimum cash-out must be ${formatCents(MIN_CASHOUT_MAX_CENTS)} or less.`);
  }

  if (typeof allowNegative !== 'boolean') {
    throw new RangeError('Allow negative balance must be true or false.');
  }

  return {
    vaultPct,
    minCashoutCents,
    allowNegative
  };
}

export function validateManualAdjustmentInput(
  input: ManualAdjustmentInput
): ValidatedManualAdjustment {
  if (!input || typeof input !== 'object') {
    throw new RangeError('Adjustment details are required.');
  }

  const { direction, amountCents, note } = input;

  if (direction !== 'credit' && direction !== 'debit') {
    throw new RangeError('Adjustment direction must be credit or debit.');
  }

  if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents)) {
    throw new RangeError('Adjustment amount must be a whole cent amount.');
  }
  if (amountCents < MANUAL_ADJUSTMENT_MIN_CENTS) {
    throw new RangeError('Adjustment amount must be at least $0.01.');
  }
  if (amountCents > MANUAL_ADJUSTMENT_MAX_CENTS) {
    throw new RangeError(
      `Adjustment amount must be ${formatCents(MANUAL_ADJUSTMENT_MAX_CENTS)} or less.`
    );
  }

  if (typeof note !== 'string') {
    throw new RangeError('A note is required for a manual adjustment.');
  }
  const trimmedNote = note.trim();
  if (trimmedNote.length === 0) {
    throw new RangeError('A note is required for a manual adjustment.');
  }
  if (trimmedNote.length > ADJUSTMENT_NOTE_MAX_LENGTH) {
    throw new RangeError(
      `Adjustment note must be ${ADJUSTMENT_NOTE_MAX_LENGTH} characters or fewer.`
    );
  }

  return {
    direction,
    amountCents,
    signedAmountCents: direction === 'credit' ? amountCents : -amountCents,
    note: trimmedNote
  };
}

export function validateVaultActionInput(
  input: VaultActionInput,
  currentVaultCents?: number
): ValidatedVaultAction {
  if (!input || typeof input !== 'object') {
    throw new RangeError('Vault amount is required.');
  }

  const { amountCents, note } = input;

  if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new RangeError('Vault amount must be at least $0.01.');
  }

  if (currentVaultCents !== undefined) {
    if (
      typeof currentVaultCents !== 'number' ||
      !Number.isSafeInteger(currentVaultCents) ||
      currentVaultCents < 0
    ) {
      throw new RangeError('Current Vault balance must be a non-negative whole cent amount.');
    }
    if (amountCents > currentVaultCents) {
      throw new RangeError(
        `Vault amount cannot exceed the current Vault balance (${formatCents(currentVaultCents)}).`
      );
    }
  }

  if (note !== undefined) {
    if (typeof note !== 'string') {
      throw new RangeError('Vault note must be text.');
    }
    const trimmed = note.trim();
    if (trimmed.length > ADJUSTMENT_NOTE_MAX_LENGTH) {
      throw new RangeError(`Vault note must be ${ADJUSTMENT_NOTE_MAX_LENGTH} characters or fewer.`);
    }
    if (trimmed.length > 0) {
      return { amountCents, note: trimmed };
    }
  }

  return { amountCents };
}
