import { formatUsdCents } from '$lib/components/ui';
import type { FamilyBoardChoreItemView } from '$lib/server/family-service';

export interface BoardChoreStatusPresentation {
  readonly label: string;
  readonly detail?: string;
  readonly pillClass: string;
  readonly iconWrapClass: string;
  readonly muted: boolean;
}

const BOARD_DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC'
});

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

export function formatBoardDateHeading(localDay: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDay);
  if (!match) {
    return localDay;
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const utcDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return BOARD_DATE_FORMATTER.format(utcDate);
}

export function getBoardGridLayoutClass(kidCount: number): string {
  const base = 'flex w-full min-w-0 snap-x snap-mandatory gap-4 overflow-x-auto pb-4';
  if (kidCount <= 1) {
    return `${base} md:grid md:max-w-md md:grid-cols-1 md:overflow-visible`;
  }
  if (kidCount === 2) {
    return `${base} md:grid md:grid-cols-2 md:overflow-visible`;
  }
  if (kidCount === 3) {
    return `${base} md:grid md:grid-cols-2 md:overflow-visible lg:grid-cols-3`;
  }
  return `${base} md:grid md:grid-cols-2 md:overflow-visible lg:grid-cols-3 xl:grid-cols-4`;
}

export function describeBoardChoreStatus(
  chore: FamilyBoardChoreItemView
): BoardChoreStatusPresentation {
  switch (chore.status) {
    case 'due':
      return {
        label: 'To do',
        pillClass: 'bg-accent-soft text-accent-strong',
        iconWrapClass: 'bg-accent-soft text-accent-strong',
        muted: false
      };
    case 'pending':
      return {
        label: 'Waiting for approval',
        pillClass: 'bg-status-warning-soft text-status-warning',
        iconWrapClass: 'bg-status-warning-soft text-status-warning',
        muted: false
      };
    case 'approved':
      return {
        label: `Earned ${formatUsdCents(chore.rewardCents)}`,
        pillClass: 'bg-status-success-soft text-status-success',
        iconWrapClass: 'bg-status-success-soft text-status-success',
        muted: false
      };
    case 'sent_back':
      return {
        label: 'Sent back',
        ...(chore.reason ? { detail: chore.reason } : {}),
        pillClass: 'bg-status-warning-soft text-status-warning',
        iconWrapClass: 'bg-status-warning-soft text-status-warning',
        muted: false
      };
    case 'taken_by_sibling':
      return {
        label: `${chore.takenByName ?? 'Sibling'}'s on it`,
        pillClass: 'bg-surface-subtle text-ink-secondary',
        iconWrapClass: 'bg-surface-subtle text-ink-muted',
        muted: true
      };
    default:
      return assertNever(chore.status);
  }
}
