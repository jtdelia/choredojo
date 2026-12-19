import { describe, expect, it } from 'vitest';
import {
  ADJUSTMENT_NOTE_MAX_LENGTH,
  DEFAULT_VAULT_PCT,
  MANUAL_ADJUSTMENT_MAX_CENTS,
  MANUAL_ADJUSTMENT_MIN_CENTS,
  MIN_CASHOUT_MAX_CENTS,
  MIN_CASHOUT_MIN_CENTS,
  validateKidMoneyRulesInput,
  validateManualAdjustmentInput,
  validateVaultActionInput,
  VAULT_PCT_MAX,
  VAULT_PCT_MIN
} from './money-rules';

describe('domain/money-rules', () => {
  it('defines default Vault share of 20% and expected bounds', () => {
    expect(DEFAULT_VAULT_PCT).toBe(20);
    expect(VAULT_PCT_MIN).toBe(0);
    expect(VAULT_PCT_MAX).toBe(100);
    expect(MIN_CASHOUT_MIN_CENTS).toBe(0);
    expect(MIN_CASHOUT_MAX_CENTS).toBe(100_000);
    expect(MANUAL_ADJUSTMENT_MIN_CENTS).toBe(1);
    expect(MANUAL_ADJUSTMENT_MAX_CENTS).toBe(100_000);
  });

  it('accepts valid Kid money rules at boundaries and typical values', () => {
    expect(
      validateKidMoneyRulesInput({
        vaultPct: 0,
        minCashoutCents: 0,
        allowNegative: false
      })
    ).toEqual({
      vaultPct: 0,
      minCashoutCents: 0,
      allowNegative: false
    });

    expect(
      validateKidMoneyRulesInput({
        vaultPct: DEFAULT_VAULT_PCT,
        minCashoutCents: 500,
        allowNegative: true
      })
    ).toEqual({
      vaultPct: 20,
      minCashoutCents: 500,
      allowNegative: true
    });

    expect(
      validateKidMoneyRulesInput({
        vaultPct: 100,
        minCashoutCents: MIN_CASHOUT_MAX_CENTS,
        allowNegative: true
      })
    ).toEqual({
      vaultPct: 100,
      minCashoutCents: MIN_CASHOUT_MAX_CENTS,
      allowNegative: true
    });
  });

  it('rejects invalid vaultPct, minCashoutCents, and allowNegative values', () => {
    expect(() =>
      validateKidMoneyRulesInput({ vaultPct: -1, minCashoutCents: 0, allowNegative: false })
    ).toThrow(RangeError);
    expect(() =>
      validateKidMoneyRulesInput({ vaultPct: 101, minCashoutCents: 0, allowNegative: false })
    ).toThrow(RangeError);
    expect(() =>
      validateKidMoneyRulesInput({ vaultPct: 20.5, minCashoutCents: 0, allowNegative: false })
    ).toThrow(RangeError);
    expect(() =>
      validateKidMoneyRulesInput({ vaultPct: Number.NaN, minCashoutCents: 0, allowNegative: false })
    ).toThrow(RangeError);

    expect(() =>
      validateKidMoneyRulesInput({ vaultPct: 20, minCashoutCents: -1, allowNegative: false })
    ).toThrow(RangeError);
    expect(() =>
      validateKidMoneyRulesInput({
        vaultPct: 20,
        minCashoutCents: MIN_CASHOUT_MAX_CENTS + 1,
        allowNegative: false
      })
    ).toThrow(RangeError);
    expect(() =>
      validateKidMoneyRulesInput({ vaultPct: 20, minCashoutCents: 12.5, allowNegative: false })
    ).toThrow(RangeError);

    expect(() =>
      validateKidMoneyRulesInput({
        vaultPct: 20,
        minCashoutCents: 0,
        allowNegative: 'true' as unknown as boolean
      })
    ).toThrow(RangeError);
  });

  it('validates manual credit and debit adjustments with required trimmed note', () => {
    expect(
      validateManualAdjustmentInput({
        direction: 'credit',
        amountCents: 250,
        note: '  Helped wash the car  '
      })
    ).toEqual({
      direction: 'credit',
      amountCents: 250,
      signedAmountCents: 250,
      note: 'Helped wash the car'
    });

    expect(
      validateManualAdjustmentInput({
        direction: 'debit',
        amountCents: 175,
        note: 'Replaced lost library book'
      })
    ).toEqual({
      direction: 'debit',
      amountCents: 175,
      signedAmountCents: -175,
      note: 'Replaced lost library book'
    });

    expect(() =>
      validateManualAdjustmentInput({
        direction: 'credit',
        amountCents: 0,
        note: 'Zero'
      })
    ).toThrow(RangeError);
    expect(() =>
      validateManualAdjustmentInput({
        direction: 'debit',
        amountCents: -100,
        note: 'Negative input'
      })
    ).toThrow(RangeError);
    expect(() =>
      validateManualAdjustmentInput({
        direction: 'credit',
        amountCents: MANUAL_ADJUSTMENT_MAX_CENTS + 1,
        note: 'Too large'
      })
    ).toThrow(RangeError);
    expect(() =>
      validateManualAdjustmentInput({
        direction: 'credit',
        amountCents: 100,
        note: '   '
      })
    ).toThrow(RangeError);
    expect(() =>
      validateManualAdjustmentInput({
        direction: 'credit',
        amountCents: 100,
        note: 'x'.repeat(ADJUSTMENT_NOTE_MAX_LENGTH + 1)
      })
    ).toThrow(RangeError);
    expect(() =>
      validateManualAdjustmentInput({
        direction: 'bonus' as never,
        amountCents: 100,
        note: 'Invalid direction'
      })
    ).toThrow(RangeError);
  });

  it('validates Vault release and pay-out amounts and optional notes against current Vault balance', () => {
    expect(validateVaultActionInput({ amountCents: 500 }, 500)).toEqual({
      amountCents: 500
    });
    expect(validateVaultActionInput({ amountCents: 250, note: '  Birthday bike  ' }, 500)).toEqual({
      amountCents: 250,
      note: 'Birthday bike'
    });
    expect(validateVaultActionInput({ amountCents: 100, note: '   ' }, 500)).toEqual({
      amountCents: 100
    });

    expect(() => validateVaultActionInput({ amountCents: 0 }, 500)).toThrow(RangeError);
    expect(() => validateVaultActionInput({ amountCents: -50 }, 500)).toThrow(RangeError);
    expect(() => validateVaultActionInput({ amountCents: 12.5 }, 500)).toThrow(RangeError);
    expect(() => validateVaultActionInput({ amountCents: 501 }, 500)).toThrow(RangeError);
    expect(() => validateVaultActionInput({ amountCents: 1 }, 0)).toThrow(RangeError);
    expect(() =>
      validateVaultActionInput(
        { amountCents: 100, note: 'n'.repeat(ADJUSTMENT_NOTE_MAX_LENGTH + 1) },
        500
      )
    ).toThrow(RangeError);
  });
});
