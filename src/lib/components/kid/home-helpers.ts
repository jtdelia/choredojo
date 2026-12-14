import type { CelebrationSummaryItem } from '$lib/components/ui';
import type { BeltId } from '$lib/server/domain';
import type { KidHomeBeltTileView } from '$lib/server/family-service';
import type { CelebrationRecord } from '$lib/server/store';

export const REQUEST_AMOUNT_MIN_CENTS = 1;
export const REQUEST_AMOUNT_MAX_CENTS = 10_000;
export const REQUEST_NAME_MAX_LENGTH = 60;
export const REQUEST_AMOUNT_PRESET_CENTS = [25, 50, 75, 100] as const;

export type ParseDollarAmountResult =
  { readonly ok: true; readonly cents: number } | { readonly ok: false; readonly error: string };

export interface ProgressRingGeometry {
  readonly ratio: number;
  readonly percent: number;
  readonly circumference: number;
  readonly dashOffset: number;
}

export interface BeltProgressSummary {
  readonly progressPct: number;
  readonly label: string;
}

export interface BeltBadgeTokens {
  readonly swatchClass: string;
  readonly pillClass: string;
}

export interface CelebrationSheetSummary {
  readonly celebrationIds: string[];
  readonly items: CelebrationSummaryItem[];
  readonly oldBalanceCents?: number;
  readonly newBalanceCents?: number;
  readonly title: string;
  readonly description: string;
}

const DOLLAR_PATTERN = /^\$?\s*(\d+)(?:\.(\d{1,2}))?$/;

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

export function parseDollarAmountToCents(raw: string): ParseDollarAmountResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Enter a suggested amount between $0.01 and $100.00.' };
  }

  const match = DOLLAR_PATTERN.exec(trimmed);
  if (!match) {
    return { ok: false, error: 'Enter a valid dollar amount (up to 2 decimals).' };
  }

  const dollars = Number.parseInt(match[1], 10);
  const centsPart = (match[2] ?? '').padEnd(2, '0');
  const fractionalCents = Number.parseInt(centsPart, 10);
  const totalCents = dollars * 100 + fractionalCents;

  if (
    !Number.isSafeInteger(totalCents) ||
    totalCents < REQUEST_AMOUNT_MIN_CENTS ||
    totalCents > REQUEST_AMOUNT_MAX_CENTS
  ) {
    return { ok: false, error: 'Suggested amount must be between $0.01 and $100.00.' };
  }

  return { ok: true, cents: totalCents };
}

export function computeProgressRingGeometry(
  doneCount: number,
  dueCount: number,
  radius = 26
): ProgressRingGeometry {
  const safeRadius = Math.max(1, radius);
  const circumference = 2 * Math.PI * safeRadius;
  if (dueCount <= 0) {
    return {
      ratio: 0,
      percent: 0,
      circumference,
      dashOffset: circumference
    };
  }

  const ratio = Math.max(0, Math.min(1, doneCount / dueCount));
  return {
    ratio,
    percent: Math.round(ratio * 100),
    circumference,
    dashOffset: circumference * (1 - ratio)
  };
}

export function computeBeltProgress(beltTile: KidHomeBeltTileView): BeltProgressSummary {
  if (beltTile.nextBeltName === null || beltTile.nextBeltDays === null) {
    return {
      progressPct: 100,
      label: `${beltTile.perfectDays} perfect days · Top belt!`
    };
  }

  const span = Math.max(1, beltTile.nextBeltDays - beltTile.currentBeltMinDays);
  const earnedInTier = Math.max(0, beltTile.perfectDays - beltTile.currentBeltMinDays);
  const progressPct = Math.min(100, Math.round((earnedInTier / span) * 100));

  return {
    progressPct,
    label: `${beltTile.perfectDays} / ${beltTile.nextBeltDays} perfect days to ${beltTile.nextBeltName}`
  };
}

export function beltBadgeTokens(belt: BeltId): BeltBadgeTokens {
  switch (belt) {
    case 'white':
      return {
        swatchClass: 'bg-belt-white border border-border-strong',
        pillClass: 'bg-surface-subtle text-ink border border-border-strong'
      };
    case 'yellow':
      return {
        swatchClass: 'bg-belt-yellow',
        pillClass: 'bg-status-warning-soft text-status-warning border border-belt-yellow/40'
      };
    case 'orange':
      return {
        swatchClass: 'bg-belt-orange',
        pillClass: 'bg-status-warning-soft text-status-warning border border-belt-orange/40'
      };
    case 'green':
      return {
        swatchClass: 'bg-belt-green',
        pillClass: 'bg-status-success-soft text-status-success border border-belt-green/40'
      };
    case 'blue':
      return {
        swatchClass: 'bg-belt-blue',
        pillClass: 'bg-accent-soft text-accent-strong border border-belt-blue/40'
      };
    case 'purple':
      return {
        swatchClass: 'bg-belt-purple',
        pillClass: 'bg-accent-soft text-accent-strong border border-belt-purple/40'
      };
    case 'brown':
      return {
        swatchClass: 'bg-belt-brown',
        pillClass: 'bg-surface-subtle text-ink border border-belt-brown/40'
      };
    case 'black':
      return {
        swatchClass: 'bg-belt-black border border-border-strong',
        pillClass: 'bg-surface-subtle text-ink border border-border-strong'
      };
    default:
      return assertNever(belt);
  }
}

export function formatStreakLabel(streak: number): string {
  const safeStreak = Math.max(0, Math.floor(streak));
  return `${safeStreak}-day streak`;
}

function readStringPayloadField(payload: Record<string, unknown>, key: string): string | null {
  const raw = payload[key];
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function celebrationKindRank(kind: CelebrationRecord['kind']): number {
  switch (kind) {
    case 'approval':
      return 0;
    case 'badge':
      return 1;
    case 'belt':
      return 2;
    default:
      return assertNever(kind);
  }
}

function compareCelebrations(a: CelebrationRecord, b: CelebrationRecord): number {
  const timeCmp = a.createdAt.localeCompare(b.createdAt);
  if (timeCmp !== 0) {
    return timeCmp;
  }
  const kindCmp = celebrationKindRank(a.kind) - celebrationKindRank(b.kind);
  if (kindCmp !== 0) {
    return kindCmp;
  }
  if (a.kind === 'approval' && b.kind === 'approval') {
    const oldCmp = a.payload.oldBalanceCents - b.payload.oldBalanceCents;
    if (oldCmp !== 0) {
      return oldCmp;
    }
    const newCmp = a.payload.newBalanceCents - b.payload.newBalanceCents;
    if (newCmp !== 0) {
      return newCmp;
    }
  }
  return a.id.localeCompare(b.id);
}

export function summarizeCelebrations(
  records: readonly CelebrationRecord[]
): CelebrationSheetSummary {
  const celebrationIds: string[] = [];
  const items: CelebrationSummaryItem[] = [];
  let oldBalanceCents: number | undefined;
  let newBalanceCents: number | undefined;
  let approvalCount = 0;
  let beltCount = 0;
  let badgeCount = 0;

  for (const record of [...records].sort(compareCelebrations)) {
    celebrationIds.push(record.id);

    switch (record.kind) {
      case 'approval': {
        approvalCount += 1;
        if (oldBalanceCents === undefined) {
          oldBalanceCents = record.payload.oldBalanceCents;
        }
        newBalanceCents = record.payload.newBalanceCents;
        const subtitle =
          record.payload.source === 'completion' ? 'Chore approved' : 'Request approved';
        items.push({
          id: record.id,
          kind: 'approval',
          title: record.payload.title,
          subtitle,
          amountCents: record.payload.amountCents
        });
        break;
      }
      case 'badge': {
        badgeCount += 1;
        const badgeName = readStringPayloadField(record.payload, 'badgeName');
        const title =
          badgeName ?? readStringPayloadField(record.payload, 'title') ?? 'New badge unlocked';
        const subtitle =
          readStringPayloadField(record.payload, 'description') ??
          readStringPayloadField(record.payload, 'subtitle') ??
          undefined;
        const icon = readStringPayloadField(record.payload, 'icon') ?? undefined;
        items.push({
          id: record.id,
          kind: 'badge',
          title,
          ...(subtitle ? { subtitle } : {}),
          ...(icon ? { icon } : {})
        });
        break;
      }
      case 'belt': {
        beltCount += 1;
        const beltName = readStringPayloadField(record.payload, 'beltName');
        const title = beltName
          ? `${beltName} belt`
          : (readStringPayloadField(record.payload, 'title') ?? 'New belt earned');
        const subtitle = readStringPayloadField(record.payload, 'subtitle') ?? undefined;
        items.push({
          id: record.id,
          kind: 'belt',
          title,
          ...(subtitle ? { subtitle } : {})
        });
        break;
      }
      default:
        assertNever(record);
    }
  }

  let title: string;
  let description: string;
  if (approvalCount > 0) {
    title = 'Nice work!';
    if (beltCount > 0 && badgeCount > 0) {
      description = 'Your approvals, new belt, and new badge are in.';
    } else if (beltCount > 0) {
      description = 'Your approvals and new belt are in.';
    } else if (badgeCount > 0) {
      description =
        approvalCount === 1 && badgeCount === 1
          ? 'Your approval and a new badge are in.'
          : 'Your approvals and new badges are in.';
    } else if (approvalCount === 1) {
      description = 'A parent approved your work.';
    } else {
      description = `A parent approved ${approvalCount} items.`;
    }
  } else if (badgeCount > 0 && beltCount === 0) {
    title = badgeCount === 1 ? 'New badge earned!' : 'New badges earned!';
    description =
      badgeCount === 1
        ? 'You unlocked a milestone badge.'
        : `You unlocked ${badgeCount} milestone badges.`;
  } else if (beltCount > 0 && badgeCount === 0) {
    title = 'New belt earned!';
    description =
      beltCount === 1 ? 'You moved up the belt ladder.' : `You earned ${beltCount} new belts.`;
  } else if (beltCount > 0 && badgeCount > 0) {
    title = 'Way to go!';
    description = 'You earned a new belt and badge.';
  } else {
    title = 'Way to go!';
    description = 'Your latest accomplishments are in.';
  }

  const summary: CelebrationSheetSummary = {
    celebrationIds,
    items,
    title,
    description
  };
  if (oldBalanceCents !== undefined) {
    return {
      ...summary,
      oldBalanceCents,
      newBalanceCents
    };
  }
  return summary;
}

export function parseCelebrationIdsFromFormData(formData: FormData): string[] {
  const ids = new Set<string>();

  for (const entry of formData.getAll('celebrationId')) {
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (trimmed.length > 0) {
        ids.add(trimmed);
      }
    }
  }

  for (const entry of formData.getAll('celebrationIds')) {
    if (typeof entry !== 'string') {
      continue;
    }
    const trimmed = entry.trim();
    if (trimmed.length === 0) {
      continue;
    }
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string' && item.trim().length > 0) {
              ids.add(item.trim());
            }
          }
          continue;
        }
      } catch {
        // Fall through to comma-separated parsing.
      }
    }
    for (const part of trimmed.split(',')) {
      const piece = part.trim();
      if (piece.length > 0) {
        ids.add(piece);
      }
    }
  }

  return Array.from(ids);
}
