import type { AccentColorId } from './appearance';

export type ClientMemberRole = 'parent' | 'kid';
export type ClientSessionKind = 'parent' | 'board' | 'kid';

export type ClientPinLockout =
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

export interface ClientProfile {
  id: string;
  role: ClientMemberRole;
  name: string;
  age?: number;
  color: AccentColorId;
  avatar: string;
  hasPin: boolean;
  pinRequired: boolean;
  pinLockout: ClientPinLockout;
  isActive: boolean;
}

export interface ClientSession {
  kind: ClientSessionKind;
  sessionId: string;
  memberId: string | null;
  lockedKidId: string | null;
  activeMemberId: string | null;
  activeMemberRole: ClientMemberRole | null;
  canAccessParent: boolean;
  label?: string;
}

export interface ClientFamilySummary {
  name: string;
  timezone: string;
  rev: number;
}
