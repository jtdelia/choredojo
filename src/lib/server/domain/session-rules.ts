import { BOARD_PARENT_IDLE_TIMEOUT_MS } from '$lib/board-idle-timeout';
export { BOARD_PARENT_IDLE_TIMEOUT_MS } from '$lib/board-idle-timeout';

export type SessionKind = 'parent' | 'board' | 'kid';
export type MemberRole = 'parent' | 'kid';

export const SESSION_TTL_DAYS = 90;
export const SESSION_TTL_SECONDS = SESSION_TTL_DAYS * 24 * 60 * 60;
export const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;

export const BOARD_VIEW_IDLE_TIMEOUT_MS = 2 * 60 * 1000;

export const DEVICE_LINK_TTL_MS = 10 * 60 * 1000;
export const DEVICE_LINK_CODE_LENGTH = 6;

export interface ProfileSwitchContext {
  sessionKind: SessionKind;
  sessionMemberId: string | null;
  lockedKidId: string | null;
  activeMemberId: string | null;
}

export interface ProfileSwitchTarget {
  memberId: string;
  role: MemberRole;
  archived: boolean;
}

export type ProfileSwitchRejectionReason =
  'archived' | 'forbidden_parent_on_kid_device' | 'forbidden_other_parent' | 'locked_to_other_kid';

export type ProfileSwitchDecision =
  | {
      allowed: true;
      pinRequired: boolean;
    }
  | {
      allowed: false;
      reason: ProfileSwitchRejectionReason;
    };

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

export function computeSessionExpiry(now: Date): Date {
  return new Date(now.getTime() + SESSION_TTL_MS);
}

export function computeDeviceLinkExpiry(now: Date): Date {
  return new Date(now.getTime() + DEVICE_LINK_TTL_MS);
}

export function isSessionExpired(expiresAt: string | Date, now: Date): boolean {
  const expiryMs = typeof expiresAt === 'string' ? Date.parse(expiresAt) : expiresAt.getTime();
  if (!Number.isFinite(expiryMs)) {
    return true;
  }
  return now.getTime() >= expiryMs;
}

export function isBoardParentIdle(parentUnlockedAt: string | null | undefined, now: Date): boolean {
  if (!parentUnlockedAt) {
    return true;
  }
  const unlockedMs = Date.parse(parentUnlockedAt);
  if (!Number.isFinite(unlockedMs)) {
    return true;
  }
  return now.getTime() - unlockedMs >= BOARD_PARENT_IDLE_TIMEOUT_MS;
}

export function isBoardKidIdle(lastSeenAt: string | null | undefined, now: Date): boolean {
  if (!lastSeenAt) {
    return true;
  }
  const lastSeenMs = Date.parse(lastSeenAt);
  if (!Number.isFinite(lastSeenMs)) {
    return true;
  }
  return now.getTime() - lastSeenMs >= BOARD_VIEW_IDLE_TIMEOUT_MS;
}

export function evaluateProfileSwitch(
  context: ProfileSwitchContext,
  target: ProfileSwitchTarget
): ProfileSwitchDecision {
  if (target.archived) {
    return { allowed: false, reason: 'archived' };
  }

  switch (context.sessionKind) {
    case 'parent': {
      switch (target.role) {
        case 'kid':
          return { allowed: true, pinRequired: false };
        case 'parent':
          if (context.sessionMemberId !== null && target.memberId === context.sessionMemberId) {
            return { allowed: true, pinRequired: false };
          }
          return { allowed: false, reason: 'forbidden_other_parent' };
        default:
          return assertNever(target.role);
      }
    }
    case 'board': {
      switch (target.role) {
        case 'kid':
        case 'parent':
          return { allowed: true, pinRequired: true };
        default:
          return assertNever(target.role);
      }
    }
    case 'kid': {
      switch (target.role) {
        case 'parent':
          return { allowed: false, reason: 'forbidden_parent_on_kid_device' };
        case 'kid': {
          if (context.lockedKidId !== null) {
            if (context.lockedKidId !== target.memberId) {
              return { allowed: false, reason: 'locked_to_other_kid' };
            }
            return { allowed: true, pinRequired: false };
          }
          const alreadyActive = context.activeMemberId === target.memberId;
          return { allowed: true, pinRequired: !alreadyActive };
        }
        default:
          return assertNever(target.role);
      }
    }
    default:
      return assertNever(context.sessionKind);
  }
}

export function canAccessParentFeatures(
  sessionKind: SessionKind,
  activeMemberRole: MemberRole | null,
  parentUnlockedAt: string | null | undefined,
  now: Date
): boolean {
  switch (sessionKind) {
    case 'parent':
      return activeMemberRole === 'parent';
    case 'board':
      return activeMemberRole === 'parent' && !isBoardParentIdle(parentUnlockedAt, now);
    case 'kid':
      return false;
    default:
      return assertNever(sessionKind);
  }
}
