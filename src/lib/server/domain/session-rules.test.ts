import { describe, expect, it } from 'vitest';
import {
  BOARD_PARENT_IDLE_TIMEOUT_MS,
  BOARD_VIEW_IDLE_TIMEOUT_MS,
  canAccessParentFeatures,
  computeDeviceLinkExpiry,
  computeSessionExpiry,
  DEVICE_LINK_CODE_LENGTH,
  DEVICE_LINK_TTL_MS,
  evaluateProfileSwitch,
  isBoardKidIdle,
  isBoardParentIdle,
  isSessionExpired,
  SESSION_TTL_DAYS,
  SESSION_TTL_MS,
  SESSION_TTL_SECONDS
} from './session-rules';

describe('session constants and expiry rules', () => {
  it('defines Spec section 2 and 3.10 session/device timeouts accurately', () => {
    expect(SESSION_TTL_DAYS).toBe(90);
    expect(SESSION_TTL_SECONDS).toBe(90 * 24 * 60 * 60);
    expect(SESSION_TTL_MS).toBe(90 * 24 * 60 * 60 * 1000);
    expect(BOARD_PARENT_IDLE_TIMEOUT_MS).toBe(5 * 60 * 1000);
    expect(BOARD_VIEW_IDLE_TIMEOUT_MS).toBe(2 * 60 * 1000);
    expect(DEVICE_LINK_TTL_MS).toBe(10 * 60 * 1000);
    expect(DEVICE_LINK_CODE_LENGTH).toBe(6);
  });

  it('computes 90-day sliding expiry and detects expired sessions', () => {
    const t0 = new Date('2026-06-15T12:00:00.000Z');
    const expiry = computeSessionExpiry(t0);
    expect(expiry.toISOString()).toBe('2026-09-13T12:00:00.000Z');

    expect(isSessionExpired(expiry, new Date('2026-09-13T11:59:59.999Z'))).toBe(false);
    expect(isSessionExpired(expiry, new Date('2026-09-13T12:00:00.000Z'))).toBe(true);
    expect(isSessionExpired(expiry.toISOString(), new Date('2026-09-14T00:00:00.000Z'))).toBe(true);
  });

  it('computes 10-minute device link expiry', () => {
    const t0 = new Date('2026-06-15T12:00:00.000Z');
    expect(computeDeviceLinkExpiry(t0).toISOString()).toBe('2026-06-15T12:10:00.000Z');
  });

  it('enforces the 5-minute idle lock for Parents on a Family board', () => {
    const unlockedAt = '2026-06-15T12:00:00.000Z';

    expect(isBoardParentIdle(unlockedAt, new Date('2026-06-15T12:04:59.999Z'))).toBe(false);
    expect(isBoardParentIdle(unlockedAt, new Date('2026-06-15T12:05:00.000Z'))).toBe(true);
    expect(isBoardParentIdle(null, new Date('2026-06-15T12:00:01.000Z'))).toBe(true);
    expect(isBoardParentIdle(undefined, new Date('2026-06-15T12:00:01.000Z'))).toBe(true);
  });

  it('enforces the 2-minute idle lock for Kids on a Family board', () => {
    const lastSeenAt = '2026-06-15T12:00:00.000Z';

    expect(isBoardKidIdle(lastSeenAt, new Date('2026-06-15T12:01:59.999Z'))).toBe(false);
    expect(isBoardKidIdle(lastSeenAt, new Date('2026-06-15T12:02:00.000Z'))).toBe(true);
    expect(isBoardKidIdle(null, new Date('2026-06-15T12:00:01.000Z'))).toBe(true);
    expect(isBoardKidIdle(undefined, new Date('2026-06-15T12:00:01.000Z'))).toBe(true);
    expect(isBoardKidIdle('not-a-date', new Date('2026-06-15T12:00:01.000Z'))).toBe(true);
  });
});

describe('device and profile switching matrix (Spec section 2)', () => {
  it('allows a Parent phone to switch to own Parent or any Kid without a PIN, and blocks other Parents', () => {
    const context = {
      sessionKind: 'parent' as const,
      sessionMemberId: 'parent-1',
      lockedKidId: null,
      activeMemberId: 'kid-1'
    };

    // Switching back from a kid profile to own parent needs no PIN
    expect(
      evaluateProfileSwitch(context, { memberId: 'parent-1', role: 'parent', archived: false })
    ).toEqual({ allowed: true, pinRequired: false });

    // Switching to any kid needs no PIN on parent's phone
    expect(
      evaluateProfileSwitch(context, { memberId: 'kid-2', role: 'kid', archived: false })
    ).toEqual({ allowed: true, pinRequired: false });

    // Cannot switch to another co-parent on this parent's phone
    expect(
      evaluateProfileSwitch(context, { memberId: 'parent-2', role: 'parent', archived: false })
    ).toEqual({ allowed: false, reason: 'forbidden_other_parent' });
  });

  it('requires a PIN for every Kid and Parent on a Family board', () => {
    const context = {
      sessionKind: 'board' as const,
      sessionMemberId: null,
      lockedKidId: null,
      activeMemberId: null
    };

    expect(
      evaluateProfileSwitch(context, { memberId: 'kid-1', role: 'kid', archived: false })
    ).toEqual({ allowed: true, pinRequired: true });

    expect(
      evaluateProfileSwitch(context, { memberId: 'parent-1', role: 'parent', archived: false })
    ).toEqual({ allowed: true, pinRequired: true });
  });

  it('restricts a Kid device to Kids only, requiring target Kid PIN when switching between Kids', () => {
    const unlockedKidDevice = {
      sessionKind: 'kid' as const,
      sessionMemberId: null,
      lockedKidId: null,
      activeMemberId: 'kid-1'
    };

    // Never allows switching to a parent
    expect(
      evaluateProfileSwitch(unlockedKidDevice, {
        memberId: 'parent-1',
        role: 'parent',
        archived: false
      })
    ).toEqual({ allowed: false, reason: 'forbidden_parent_on_kid_device' });

    // Switching to another kid requires target kid's PIN
    expect(
      evaluateProfileSwitch(unlockedKidDevice, { memberId: 'kid-2', role: 'kid', archived: false })
    ).toEqual({ allowed: true, pinRequired: true });

    // Staying on the currently active kid needs no PIN
    expect(
      evaluateProfileSwitch(unlockedKidDevice, { memberId: 'kid-1', role: 'kid', archived: false })
    ).toEqual({ allowed: true, pinRequired: false });
  });

  it('enforces single-Kid lock on a locked Kid device', () => {
    const lockedKidDevice = {
      sessionKind: 'kid' as const,
      sessionMemberId: null,
      lockedKidId: 'kid-1',
      activeMemberId: 'kid-1'
    };

    expect(
      evaluateProfileSwitch(lockedKidDevice, { memberId: 'kid-1', role: 'kid', archived: false })
    ).toEqual({ allowed: true, pinRequired: false });

    expect(
      evaluateProfileSwitch(lockedKidDevice, { memberId: 'kid-2', role: 'kid', archived: false })
    ).toEqual({ allowed: false, reason: 'locked_to_other_kid' });

    expect(
      evaluateProfileSwitch(lockedKidDevice, {
        memberId: 'parent-1',
        role: 'parent',
        archived: false
      })
    ).toEqual({ allowed: false, reason: 'forbidden_parent_on_kid_device' });
  });

  it('always blocks switching into an archived profile', () => {
    const context = {
      sessionKind: 'parent' as const,
      sessionMemberId: 'parent-1',
      lockedKidId: null,
      activeMemberId: 'parent-1'
    };

    expect(
      evaluateProfileSwitch(context, { memberId: 'kid-archived', role: 'kid', archived: true })
    ).toEqual({ allowed: false, reason: 'archived' });
  });
});

describe('parent feature access rules', () => {
  it('grants parent access on parent sessions only when active profile is parent, on unlocked non-idle board sessions, and never on kid sessions', () => {
    const now = new Date('2026-06-15T12:03:00.000Z');

    expect(canAccessParentFeatures('parent', 'parent', null, now)).toBe(true);
    expect(canAccessParentFeatures('parent', 'kid', null, now)).toBe(false);

    expect(canAccessParentFeatures('board', 'parent', '2026-06-15T12:00:00.000Z', now)).toBe(true);
    expect(canAccessParentFeatures('board', 'parent', '2026-06-15T11:57:00.000Z', now)).toBe(false);
    expect(canAccessParentFeatures('board', 'kid', '2026-06-15T12:00:00.000Z', now)).toBe(false);
    expect(canAccessParentFeatures('board', null, null, now)).toBe(false);

    expect(canAccessParentFeatures('kid', 'kid', null, now)).toBe(false);
    expect(canAccessParentFeatures('kid', 'parent', '2026-06-15T12:00:00.000Z', now)).toBe(false);
  });
});
