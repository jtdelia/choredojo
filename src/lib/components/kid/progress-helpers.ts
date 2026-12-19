import { formatUsdCents } from '$lib/components/ui';
import type { LocalDay } from '$lib/server/domain';

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
] as const;

const MIN_NON_ZERO_BAR_PCT = 12;

export function computeBarHeightPct(earnedCents: number, maxDayEarnedCents: number): number {
  if (earnedCents <= 0 || maxDayEarnedCents <= 0) {
    return 0;
  }
  const scaled = Math.round((earnedCents / maxDayEarnedCents) * 100);
  return Math.min(100, Math.max(MIN_NON_ZERO_BAR_PCT, scaled));
}

export function formatDayCountLabel(days: number): string {
  const safe = Math.max(0, Math.floor(days));
  return `${safe} ${safe === 1 ? 'day' : 'days'}`;
}

export function formatShortDateRange(start: LocalDay, end: LocalDay): string {
  const startMonth = Number.parseInt(start.slice(5, 7), 10) - 1;
  const startDay = Number.parseInt(start.slice(8, 10), 10);
  const endMonth = Number.parseInt(end.slice(5, 7), 10) - 1;
  const endDay = Number.parseInt(end.slice(8, 10), 10);

  const startMonthLabel = MONTH_SHORT_NAMES[startMonth] ?? '';
  const endMonthLabel = MONTH_SHORT_NAMES[endMonth] ?? '';

  if (startMonth === endMonth) {
    return `${startMonthLabel} ${startDay} – ${endDay}`;
  }
  return `${startMonthLabel} ${startDay} – ${endMonthLabel} ${endDay}`;
}

export function formatWeeklyChartSummary(
  totalEarnedCents: number,
  days: readonly { shortLabel: string; earnedCents: number }[]
): string {
  const breakdown = days
    .map((day) => `${day.shortLabel} ${formatUsdCents(day.earnedCents)}`)
    .join(', ');
  return `Earned ${formatUsdCents(totalEarnedCents)} this week: ${breakdown}.`;
}

export function formatBadgeEarnedDate(earnedAtIso: string, timezone = 'UTC'): string {
  const parsed = new Date(earnedAtIso);
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }

  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }).format(parsed);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }).format(parsed);
  }
}
