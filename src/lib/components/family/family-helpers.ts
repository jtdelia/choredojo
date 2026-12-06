import type { AccentColorId } from '$lib/appearance';
import { formatLockoutMinutes } from '$lib/pin-lockout';
import type { ClientMemberRole, ClientPinLockout, ClientSessionKind } from '$lib/types';

export interface FamilyMemberView {
  id: string;
  role: ClientMemberRole;
  name: string;
  age?: number;
  color: AccentColorId;
  avatar: string;
  email?: string;
  hasPin: boolean;
  pinFails: number;
  pinLockedUntil: string | null;
  pinLockedPermanent: boolean;
  pinLockout: ClientPinLockout;
  celebrationsOn: boolean;
  archivedAt?: string;
}

export interface FamilyDeviceView {
  id: string;
  kind: ClientSessionKind;
  memberId: string | null;
  lockedKidId: string | null;
  activeMemberId: string | null;
  lastSeenAt: string;
  createdAt: string;
  expiresAt: string;
  label?: string;
  isCurrent: boolean;
}

export type ClientBeltId =
  'white' | 'yellow' | 'orange' | 'green' | 'blue' | 'purple' | 'brown' | 'black';

export interface ClientBeltStep {
  id: ClientBeltId;
  name: string;
  minPerfectDays: number;
}

export const BELT_META: readonly { id: ClientBeltId; name: string; swatchClass: string }[] = [
  { id: 'white', name: 'White', swatchClass: 'bg-belt-white border border-border-strong' },
  { id: 'yellow', name: 'Yellow', swatchClass: 'bg-belt-yellow' },
  { id: 'orange', name: 'Orange', swatchClass: 'bg-belt-orange' },
  { id: 'green', name: 'Green', swatchClass: 'bg-belt-green' },
  { id: 'blue', name: 'Blue', swatchClass: 'bg-belt-blue' },
  { id: 'purple', name: 'Purple', swatchClass: 'bg-belt-purple' },
  { id: 'brown', name: 'Brown', swatchClass: 'bg-belt-brown' },
  { id: 'black', name: 'Black', swatchClass: 'bg-belt-black border border-border-strong' }
] as const;

export const QUICK_AVATAR_EMOJIS = [
  '🦊',
  '🐼',
  '🦁',
  '🐸',
  '🐙',
  '🦄',
  '🚀',
  '⚽',
  '🎨',
  '🎸',
  '⭐',
  '🥋'
] as const;

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

export function getSupportedTimeZones(currentTimezone?: string): string[] {
  const zones = new Set<string>(['UTC']);
  if (typeof Intl.supportedValuesOf === 'function') {
    for (const tz of Intl.supportedValuesOf('timeZone')) {
      zones.add(tz);
    }
  }
  const trimmedCurrent = currentTimezone?.trim();
  if (trimmedCurrent) {
    zones.add(trimmedCurrent);
  }
  return Array.from(zones).sort((a, b) => a.localeCompare(b, 'en-US'));
}

export function formatTimestampInTimezone(iso: string, timezone: string): string {
  const parsedMs = Date.parse(iso);
  if (!Number.isFinite(parsedMs)) {
    return 'Unknown';
  }
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }).format(new Date(parsedMs));
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }).format(new Date(parsedMs));
  }
}

export interface DeviceSessionDescription {
  title: string;
  subtitle: string;
}

export function describeDeviceSession(
  device: {
    kind: ClientSessionKind;
    memberId: string | null;
    lockedKidId: string | null;
    label?: string;
  },
  membersById: ReadonlyMap<string, { name: string; role: ClientMemberRole }>
): DeviceSessionDescription {
  switch (device.kind) {
    case 'parent': {
      const parentName = device.memberId ? membersById.get(device.memberId)?.name : undefined;
      const parts: string[] = [];
      if (parentName) {
        parts.push(parentName);
      }
      if (device.label && device.label !== "Parent's phone") {
        parts.push(device.label);
      }
      return {
        title: "Parent's phone",
        subtitle: parts.length > 0 ? parts.join(' · ') : 'Signed-in parent'
      };
    }
    case 'board': {
      const customLabel =
        device.label && device.label !== 'Family board' ? `${device.label} · ` : '';
      return {
        title: 'Family board',
        subtitle: `${customLabel}Shared family view`
      };
    }
    case 'kid': {
      if (device.lockedKidId) {
        const kidName = membersById.get(device.lockedKidId)?.name;
        return {
          title: 'Kid device',
          subtitle: kidName ? `Locked to ${kidName}` : 'Locked to one kid'
        };
      }
      return {
        title: 'Kid device',
        subtitle: 'All kids (choose with PIN)'
      };
    }
    default:
      return assertNever(device.kind);
  }
}

export interface PinStatusBadge {
  tone: 'neutral' | 'warning' | 'danger';
  label: string;
}

export function formatPinStatus(member: {
  hasPin: boolean;
  pinFails: number;
  pinLockout: ClientPinLockout;
}): PinStatusBadge {
  if (member.pinLockout.locked) {
    switch (member.pinLockout.reason) {
      case 'permanent':
        return {
          tone: 'danger',
          label: `PIN permanently locked (${member.pinLockout.attempts} failed attempts) · Reset PIN to unlock`
        };
      case 'temporary': {
        const minutes = formatLockoutMinutes(member.pinLockout.remainingMs);
        return {
          tone: 'danger',
          label: `PIN locked (${minutes} min left · ${member.pinLockout.attempts} failed attempts)`
        };
      }
      default:
        return assertNever(member.pinLockout);
    }
  }

  if (!member.hasPin) {
    return { tone: 'warning', label: 'No PIN set' };
  }

  if (member.pinFails > 0) {
    return {
      tone: 'warning',
      label: `${member.pinFails} failed PIN attempt${member.pinFails === 1 ? '' : 's'}`
    };
  }

  return {
    tone: 'neutral',
    label: 'PIN set · 0 failed attempts'
  };
}

export function parseBeltLadderFormData(
  formData: FormData
): { ok: true; ladder: ClientBeltStep[] } | { ok: false; error: string } {
  const ladder: ClientBeltStep[] = [];

  for (const belt of BELT_META) {
    const raw = formData.get(`belt_${belt.id}`);
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!/^\d+$/.test(trimmed)) {
      return {
        ok: false,
        error: `${belt.name} belt threshold must be a whole non-negative number.`
      };
    }
    const value = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(value) || value < 0) {
      return {
        ok: false,
        error: `${belt.name} belt threshold must be a whole non-negative number.`
      };
    }
    ladder.push({
      id: belt.id,
      name: belt.name,
      minPerfectDays: value
    });
  }

  return { ok: true, ladder };
}

export function parseOptionalKidAgeInput(
  raw: string,
  allowClear: boolean
): { ok: true; value: number | null | undefined } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: allowClear ? null : undefined };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: 'Age must be a whole number between 0 and 120.' };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 120) {
    return { ok: false, error: 'Age must be a whole number between 0 and 120.' };
  }
  return { ok: true, value: parsed };
}
