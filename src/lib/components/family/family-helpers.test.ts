import { describe, expect, it } from 'vitest';
import {
  ALLOWANCE_MAX_CENTS,
  ALLOWANCE_WEEKDAY_OPTIONS,
  describeDeviceSession,
  formatAllowanceCentsForInput,
  formatAllowanceSummary,
  formatCentsForDollarInput,
  formatMoneyRulesSummary,
  formatPinStatus,
  formatTimestampInTimezone,
  getSupportedTimeZones,
  parseAllowanceDollarInput,
  parseBeltLadderFormData,
  parseMinCashoutDollarInput,
  parseOptionalKidAgeInput,
  parsePaydayInput,
  parsePositiveDollarInput,
  parseVaultPctInput
} from './family-helpers';

describe('family-helpers', () => {
  it('returns the full IANA time zone list including UTC and common zones', () => {
    const zones = getSupportedTimeZones('America/Los_Angeles');
    expect(zones.length).toBeGreaterThan(300);
    expect(zones).toContain('UTC');
    expect(zones).toContain('America/Los_Angeles');
    expect(zones).toContain('America/New_York');
    expect(zones).toContain('Asia/Tokyo');
  });

  it('formats ISO timestamps in the family timezone and falls back safely on invalid values', () => {
    const formatted = formatTimestampInTimezone('2026-06-15T18:30:00.000Z', 'America/Los_Angeles');
    expect(formatted).toContain('Jun 15');
    expect(formatted).toContain('11:30');
    expect(formatTimestampInTimezone('not-a-date', 'America/Los_Angeles')).toBe('Unknown');
  });

  it('describes parent, family board, and locked/unlocked kid device sessions', () => {
    const membersById = new Map([
      ['p1', { name: 'Alex', role: 'parent' as const }],
      ['k1', { name: 'Riley', role: 'kid' as const }]
    ]);

    expect(
      describeDeviceSession(
        { kind: 'parent', memberId: 'p1', lockedKidId: null, label: undefined },
        membersById
      )
    ).toEqual({
      title: "Parent's phone",
      subtitle: 'Alex'
    });

    expect(
      describeDeviceSession(
        { kind: 'board', memberId: null, lockedKidId: null, label: 'Kitchen tablet' },
        membersById
      )
    ).toEqual({
      title: 'Family board',
      subtitle: 'Kitchen tablet · Shared family view'
    });

    expect(
      describeDeviceSession(
        { kind: 'kid', memberId: null, lockedKidId: 'k1', label: undefined },
        membersById
      )
    ).toEqual({
      title: 'Kid device',
      subtitle: 'Locked to Riley'
    });

    expect(
      describeDeviceSession(
        { kind: 'kid', memberId: null, lockedKidId: null, label: undefined },
        membersById
      )
    ).toEqual({
      title: 'Kid device',
      subtitle: 'All kids (choose with PIN)'
    });
  });

  it('formats PIN status across unlocked, failed attempts, temporary lockout, permanent lockout, and missing PIN', () => {
    expect(
      formatPinStatus({
        hasPin: false,
        pinFails: 0,
        pinLockout: { locked: false, attempts: 0 }
      })
    ).toEqual({ tone: 'warning', label: 'No PIN set' });

    expect(
      formatPinStatus({
        hasPin: true,
        pinFails: 0,
        pinLockout: { locked: false, attempts: 0 }
      })
    ).toEqual({ tone: 'neutral', label: 'PIN set · 0 failed attempts' });

    expect(
      formatPinStatus({
        hasPin: true,
        pinFails: 3,
        pinLockout: { locked: false, attempts: 3 }
      })
    ).toEqual({ tone: 'warning', label: '3 failed PIN attempts' });

    expect(
      formatPinStatus({
        hasPin: true,
        pinFails: 5,
        pinLockout: {
          locked: true,
          reason: 'temporary',
          attempts: 5,
          lockedUntil: '2026-06-15T18:05:00.000Z',
          remainingMs: 4 * 60 * 1000
        }
      })
    ).toEqual({ tone: 'danger', label: 'PIN locked (4 min left · 5 failed attempts)' });

    expect(
      formatPinStatus({
        hasPin: true,
        pinFails: 15,
        pinLockout: {
          locked: true,
          reason: 'permanent',
          attempts: 15
        }
      })
    ).toEqual({
      tone: 'danger',
      label: 'PIN permanently locked (15 failed attempts) · Reset PIN to unlock'
    });
  });

  it('parses belt ladder form data strictly', () => {
    const valid = new FormData();
    valid.set('belt_white', '0');
    valid.set('belt_yellow', '5');
    valid.set('belt_orange', '15');
    valid.set('belt_green', '30');
    valid.set('belt_blue', '60');
    valid.set('belt_purple', '90');
    valid.set('belt_brown', '120');
    valid.set('belt_black', '180');

    const parsed = parseBeltLadderFormData(valid);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.ladder).toHaveLength(8);
      expect(parsed.ladder[1]).toEqual({ id: 'yellow', name: 'Yellow', minPerfectDays: 5 });
      expect(parsed.ladder[7]).toEqual({ id: 'black', name: 'Black', minPerfectDays: 180 });
    }

    const invalid = new FormData();
    invalid.set('belt_white', '0');
    invalid.set('belt_yellow', 'abc');
    const badParsed = parseBeltLadderFormData(invalid);
    expect(badParsed.ok).toBe(false);
  });

  it('parses optional kid age input cleanly', () => {
    expect(parseOptionalKidAgeInput('', false)).toEqual({ ok: true, value: undefined });
    expect(parseOptionalKidAgeInput('', true)).toEqual({ ok: true, value: null });
    expect(parseOptionalKidAgeInput('9', true)).toEqual({ ok: true, value: 9 });
    expect(parseOptionalKidAgeInput('0', false)).toEqual({ ok: true, value: 0 });
    expect(parseOptionalKidAgeInput('9.5', true).ok).toBe(false);
    expect(parseOptionalKidAgeInput('abc', false).ok).toBe(false);
  });

  it('orders allowance payday weekday options Monday through Sunday and formats allowance summaries', () => {
    expect(ALLOWANCE_WEEKDAY_OPTIONS.map((option) => option.day)).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(ALLOWANCE_WEEKDAY_OPTIONS.map((option) => option.label)).toEqual([
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday'
    ]);

    expect(formatAllowanceSummary({ cents: 0 })).toBe('Off');
    expect(formatAllowanceSummary({ cents: 0, payday: 5 })).toBe('Off');
    expect(formatAllowanceSummary({ cents: 500 })).toBe('Off');
    expect(formatAllowanceSummary({ cents: 500, payday: 5 })).toBe('$5.00 every Friday');
    expect(formatAllowanceSummary({ cents: 1250, payday: 0 })).toBe('$12.50 every Sunday');
    expect(formatAllowanceSummary({ cents: ALLOWANCE_MAX_CENTS, payday: 1 })).toBe(
      '$1,000.00 every Monday'
    );

    expect(formatAllowanceCentsForInput(0)).toBe('');
    expect(formatAllowanceCentsForInput(500)).toBe('5.00');
    expect(formatAllowanceCentsForInput(1250)).toBe('12.50');
  });

  it('parses allowance dollar amounts and payday weekdays strictly', () => {
    expect(parseAllowanceDollarInput('0.01')).toEqual({ ok: true, cents: 1 });
    expect(parseAllowanceDollarInput('5')).toEqual({ ok: true, cents: 500 });
    expect(parseAllowanceDollarInput('$5.00')).toEqual({ ok: true, cents: 500 });
    expect(parseAllowanceDollarInput(' 12.5 ')).toEqual({ ok: true, cents: 1250 });
    expect(parseAllowanceDollarInput('1000.00')).toEqual({ ok: true, cents: 100_000 });

    expect(parseAllowanceDollarInput('').ok).toBe(false);
    expect(parseAllowanceDollarInput('0').ok).toBe(false);
    expect(parseAllowanceDollarInput('0.00').ok).toBe(false);
    expect(parseAllowanceDollarInput('-5.00').ok).toBe(false);
    expect(parseAllowanceDollarInput('1000.01').ok).toBe(false);
    expect(parseAllowanceDollarInput('5.123').ok).toBe(false);
    expect(parseAllowanceDollarInput('abc').ok).toBe(false);

    expect(parsePaydayInput('0')).toEqual({ ok: true, payday: 0 });
    expect(parsePaydayInput('5')).toEqual({ ok: true, payday: 5 });
    expect(parsePaydayInput('6')).toEqual({ ok: true, payday: 6 });

    expect(parsePaydayInput('').ok).toBe(false);
    expect(parsePaydayInput('-1').ok).toBe(false);
    expect(parsePaydayInput('7').ok).toBe(false);
    expect(parsePaydayInput('5.5').ok).toBe(false);
    expect(parsePaydayInput('Friday').ok).toBe(false);
  });

  it('parses and formats money rules, Vault, and adjustment inputs cleanly', () => {
    expect(formatCentsForDollarInput(0)).toBe('0.00');
    expect(formatCentsForDollarInput(500)).toBe('5.00');
    expect(formatCentsForDollarInput(1250)).toBe('12.50');

    expect(
      formatMoneyRulesSummary({ vaultPct: 20, minCashoutCents: 0, allowNegative: false })
    ).toBe('Vault 20% · No min cash-out');
    expect(
      formatMoneyRulesSummary({ vaultPct: 35, minCashoutCents: 500, allowNegative: true })
    ).toBe('Vault 35% · Min $5.00 · Negative allowed');

    expect(parseVaultPctInput('0')).toEqual({ ok: true, vaultPct: 0 });
    expect(parseVaultPctInput('20')).toEqual({ ok: true, vaultPct: 20 });
    expect(parseVaultPctInput('100')).toEqual({ ok: true, vaultPct: 100 });
    expect(parseVaultPctInput('').ok).toBe(false);
    expect(parseVaultPctInput('-1').ok).toBe(false);
    expect(parseVaultPctInput('101').ok).toBe(false);
    expect(parseVaultPctInput('20.5').ok).toBe(false);
    expect(parseVaultPctInput('abc').ok).toBe(false);

    expect(parseMinCashoutDollarInput('0')).toEqual({ ok: true, cents: 0 });
    expect(parseMinCashoutDollarInput('0.00')).toEqual({ ok: true, cents: 0 });
    expect(parseMinCashoutDollarInput('$5.00')).toEqual({ ok: true, cents: 500 });
    expect(parseMinCashoutDollarInput('1000.00')).toEqual({ ok: true, cents: 100_000 });
    expect(parseMinCashoutDollarInput('').ok).toBe(false);
    expect(parseMinCashoutDollarInput('-1.00').ok).toBe(false);
    expect(parseMinCashoutDollarInput('1000.01').ok).toBe(false);
    expect(parseMinCashoutDollarInput('5.123').ok).toBe(false);

    expect(
      parsePositiveDollarInput('0.01', { label: 'Adjustment amount', maxCents: 100_000 })
    ).toEqual({
      ok: true,
      cents: 1
    });
    expect(parsePositiveDollarInput('$2.50', { label: 'Vault amount' })).toEqual({
      ok: true,
      cents: 250
    });
    expect(parsePositiveDollarInput('0', { label: 'Vault amount' }).ok).toBe(false);
    expect(parsePositiveDollarInput('-2.00', { label: 'Vault amount' }).ok).toBe(false);
    expect(
      parsePositiveDollarInput('1000.01', { label: 'Adjustment amount', maxCents: 100_000 }).ok
    ).toBe(false);
  });
});
