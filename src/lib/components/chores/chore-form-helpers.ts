import type { AccentColorId } from '$lib/appearance';
import { formatUsdCents } from '$lib/components/ui';

export type ClientChoreMode = 'each' | 'race';
export type ClientChoreRepeat = 'daily' | 'weekdays' | 'weekends' | 'custom' | 'once';
export type ClientWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type ClientLocalDay = string;

export interface KidSummaryClientView {
  id: string;
  name: string;
  color: AccentColorId;
  avatar: string;
}

export interface ParentChorePendingChangeClientView {
  effectiveFrom: ClientLocalDay;
  mode: ClientChoreMode;
  kidIds: string[];
  kids: KidSummaryClientView[];
}

export interface ParentChoreItemClientView {
  id: string;
  name: string;
  icon: string;
  rewardCents: number;
  enabled: boolean;
  mode: ClientChoreMode;
  kidIds: string[];
  kids: KidSummaryClientView[];
  repeat: ClientChoreRepeat;
  days: ClientWeekday[];
  startsOn?: ClientLocalDay;
  endsOn?: ClientLocalDay;
  onceOn?: ClientLocalDay;
  penaltyCents?: number;
  group: 'daily' | 'weekly';
  dueToday: boolean;
  pendingAssignment: ParentChorePendingChangeClientView | null;
}

export interface ChorePrefillRequestClientView {
  id: string;
  kidId: string;
  kidName: string;
  name: string;
  icon: string;
  amountCents: number;
}

export interface ParsedChoreCreateInput {
  name: string;
  icon: string;
  rewardCents: number;
  mode: ClientChoreMode;
  kidIds: string[];
  repeat: ClientChoreRepeat;
  days: ClientWeekday[];
  startsOn?: ClientLocalDay;
  endsOn?: ClientLocalDay;
  onceOn?: ClientLocalDay;
  penaltyCents?: number;
}

export interface ParsedChoreUpdateInput {
  name: string;
  icon: string;
  rewardCents: number;
  mode: ClientChoreMode;
  kidIds: string[];
  repeat: ClientChoreRepeat;
  days: ClientWeekday[];
  startsOn: ClientLocalDay | null;
  endsOn: ClientLocalDay | null;
  onceOn: ClientLocalDay | null;
  penaltyCents: number | null;
}

export const CHORE_NAME_MAX_LENGTH = 60;
export const CHORE_REWARD_MIN_CENTS = 1;
export const CHORE_REWARD_MAX_CENTS = 10_000;
export const CHORE_PENALTY_MIN_CENTS = 0;
export const CHORE_PENALTY_MAX_CENTS = 10_000;
export const CHORE_REWARD_PRESETS_CENTS = [25, 50, 75, 100] as const;

export const WEEKDAY_OPTIONS: readonly {
  readonly day: ClientWeekday;
  readonly short: string;
  readonly full: string;
}[] = [
  { day: 1, short: 'Mon', full: 'Monday' },
  { day: 2, short: 'Tue', full: 'Tuesday' },
  { day: 3, short: 'Wed', full: 'Wednesday' },
  { day: 4, short: 'Thu', full: 'Thursday' },
  { day: 5, short: 'Fri', full: 'Friday' },
  { day: 6, short: 'Sat', full: 'Saturday' },
  { day: 0, short: 'Sun', full: 'Sunday' }
] as const;

export const REPEAT_OPTIONS: readonly {
  readonly value: ClientChoreRepeat;
  readonly label: string;
}[] = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'weekends', label: 'Weekends' },
  { value: 'custom', label: 'Custom days' },
  { value: 'once', label: 'One time' }
] as const;

const SHORT_MONTHS = [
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

const WEEKDAY_SHORT_BY_DAY: Record<ClientWeekday, string> = {
  0: 'Sun',
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat'
};

const DOLLAR_PATTERN = /^\$?\s*(\d+)?(?:\.(\d{1,2}))?$/;
const LOCAL_DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

function readStringField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function readStringArray(formData: FormData, key: string): string[] {
  return formData
    .getAll(key)
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function formatCentsToDollarInput(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.max(0, Math.round(cents)) : 0;
  const whole = Math.floor(safe / 100);
  const rem = safe % 100;
  return `${whole}.${String(rem).padStart(2, '0')}`;
}

export function parseDollarAmountToCents(
  raw: string,
  options: {
    minCents: number;
    maxCents: number;
    allowEmpty?: boolean;
    label?: string;
  }
): { ok: true; cents: number | undefined } | { ok: false; error: string } {
  const label = options.label ?? 'Amount';
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    if (options.allowEmpty) {
      return { ok: true, cents: undefined };
    }
    return {
      ok: false,
      error: `${label} is required (${formatUsdCents(options.minCents)}–${formatUsdCents(options.maxCents)}).`
    };
  }

  const match = DOLLAR_PATTERN.exec(trimmed);
  if (!match || (match[1] === undefined && match[2] === undefined)) {
    return {
      ok: false,
      error: `${label} must be a valid dollar amount (for example 0.50).`
    };
  }

  const wholePart = match[1] ? Number.parseInt(match[1], 10) : 0;
  const fracPart = match[2] ? Number.parseInt(match[2].padEnd(2, '0'), 10) : 0;
  if (!Number.isSafeInteger(wholePart) || !Number.isSafeInteger(fracPart)) {
    return { ok: false, error: `${label} is out of range.` };
  }

  const cents = wholePart * 100 + fracPart;
  if (cents < options.minCents || cents > options.maxCents) {
    return {
      ok: false,
      error: `${label} must be between ${formatUsdCents(options.minCents)} and ${formatUsdCents(options.maxCents)}.`
    };
  }

  return { ok: true, cents };
}

function parseMode(
  raw: string
): { ok: true; mode: ClientChoreMode } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed === 'each') {
    return { ok: true, mode: 'each' };
  }
  if (trimmed === 'race') {
    return { ok: true, mode: 'race' };
  }
  return { ok: false, error: 'Mode must be "Each does their own" or "First to finish".' };
}

function parseRepeat(
  raw: string
): { ok: true; repeat: ClientChoreRepeat } | { ok: false; error: string } {
  const trimmed = raw.trim();
  switch (trimmed) {
    case 'daily':
    case 'weekdays':
    case 'weekends':
    case 'custom':
    case 'once':
      return { ok: true, repeat: trimmed };
    default:
      return { ok: false, error: 'Choose a valid repeat schedule.' };
  }
}

function parseWeekdays(
  rawValues: readonly string[]
): { ok: true; days: ClientWeekday[] } | { ok: false; error: string } {
  const unique = new Set<ClientWeekday>();
  for (const raw of rawValues) {
    if (!/^[0-6]$/.test(raw)) {
      return { ok: false, error: 'Selected days must be valid weekdays.' };
    }
    unique.add(Number.parseInt(raw, 10) as ClientWeekday);
  }
  return { ok: true, days: Array.from(unique).sort((a, b) => a - b) };
}

interface ParsedSharedChoreFields {
  name: string;
  icon: string;
  rewardCents: number;
  mode: ClientChoreMode;
  kidIds: string[];
  repeat: ClientChoreRepeat;
  days: ClientWeekday[];
  startsOn?: ClientLocalDay;
  endsOn?: ClientLocalDay;
  onceOn?: ClientLocalDay;
  penaltyCents?: number;
}

function parseSharedChoreFields(
  formData: FormData
): { ok: true; fields: ParsedSharedChoreFields } | { ok: false; error: string } {
  const name = readStringField(formData, 'name').trim();
  const icon = readStringField(formData, 'icon').trim();
  const kidIds = readStringArray(formData, 'kidIds');

  const parsedReward = parseDollarAmountToCents(readStringField(formData, 'reward'), {
    minCents: CHORE_REWARD_MIN_CENTS,
    maxCents: CHORE_REWARD_MAX_CENTS,
    label: 'Reward'
  });
  if (!parsedReward.ok || parsedReward.cents === undefined) {
    return { ok: false, error: parsedReward.ok ? 'Reward is required.' : parsedReward.error };
  }

  const parsedMode = parseMode(readStringField(formData, 'mode'));
  if (!parsedMode.ok) {
    return parsedMode;
  }

  const parsedRepeat = parseRepeat(readStringField(formData, 'repeat'));
  if (!parsedRepeat.ok) {
    return parsedRepeat;
  }

  const repeat = parsedRepeat.repeat;
  switch (repeat) {
    case 'daily':
    case 'weekdays':
    case 'weekends':
    case 'custom': {
      const parsedDays =
        repeat === 'custom'
          ? parseWeekdays(readStringArray(formData, 'days'))
          : { ok: true as const, days: [] as ClientWeekday[] };
      if (!parsedDays.ok) {
        return parsedDays;
      }

      const startsOnRaw = readStringField(formData, 'startsOn').trim();
      const endsOnRaw = readStringField(formData, 'endsOn').trim();

      const fields: ParsedSharedChoreFields = {
        name,
        icon,
        rewardCents: parsedReward.cents,
        mode: parsedMode.mode,
        kidIds,
        repeat,
        days: parsedDays.days
      };
      if (startsOnRaw.length > 0) {
        fields.startsOn = startsOnRaw;
      }
      if (endsOnRaw.length > 0) {
        fields.endsOn = endsOnRaw;
      }
      return { ok: true, fields };
    }
    case 'once': {
      const onceOnRaw = readStringField(formData, 'onceOn').trim();
      const parsedPenalty = parseDollarAmountToCents(readStringField(formData, 'penalty'), {
        minCents: CHORE_PENALTY_MIN_CENTS,
        maxCents: CHORE_PENALTY_MAX_CENTS,
        allowEmpty: true,
        label: 'Penalty if missed'
      });
      if (!parsedPenalty.ok) {
        return parsedPenalty;
      }

      const fields: ParsedSharedChoreFields = {
        name,
        icon,
        rewardCents: parsedReward.cents,
        mode: parsedMode.mode,
        kidIds,
        repeat: 'once',
        days: []
      };
      if (onceOnRaw.length > 0) {
        fields.onceOn = onceOnRaw;
      }
      if (parsedPenalty.cents !== undefined) {
        fields.penaltyCents = parsedPenalty.cents;
      }
      return { ok: true, fields };
    }
    default:
      return assertNever(repeat);
  }
}

export function parseChoreCreateFormData(
  formData: FormData
): { ok: true; input: ParsedChoreCreateInput } | { ok: false; error: string } {
  const parsed = parseSharedChoreFields(formData);
  if (!parsed.ok) {
    return parsed;
  }
  return { ok: true, input: parsed.fields };
}

export function parseChoreUpdateFormData(
  formData: FormData
): { ok: true; input: ParsedChoreUpdateInput } | { ok: false; error: string } {
  const parsed = parseSharedChoreFields(formData);
  if (!parsed.ok) {
    return parsed;
  }
  const { fields } = parsed;
  return {
    ok: true,
    input: {
      name: fields.name,
      icon: fields.icon,
      rewardCents: fields.rewardCents,
      mode: fields.mode,
      kidIds: fields.kidIds,
      repeat: fields.repeat,
      days: fields.days,
      startsOn: fields.startsOn ?? null,
      endsOn: fields.endsOn ?? null,
      onceOn: fields.onceOn ?? null,
      penaltyCents: fields.penaltyCents ?? null
    }
  };
}

export function formatLocalDayShort(day: ClientLocalDay): string {
  const match = LOCAL_DAY_PATTERN.exec(day.trim());
  if (!match) {
    return day;
  }
  const year = Number.parseInt(match[1], 10);
  const monthIndex = Number.parseInt(match[2], 10) - 1;
  const dateNum = Number.parseInt(match[3], 10);
  const monthName = SHORT_MONTHS[monthIndex];
  if (!monthName) {
    return day;
  }
  return `${monthName} ${dateNum}, ${year}`;
}

function formatCustomDays(days: readonly ClientWeekday[]): string {
  if (days.length === 0) {
    return 'Custom days';
  }
  const ordered = WEEKDAY_OPTIONS.filter((opt) => days.includes(opt.day)).map(
    (opt) => WEEKDAY_SHORT_BY_DAY[opt.day]
  );
  return ordered.join(', ');
}

function formatDateBounds(startsOn?: ClientLocalDay, endsOn?: ClientLocalDay): string | null {
  if (startsOn && endsOn) {
    return `${formatLocalDayShort(startsOn)} – ${formatLocalDayShort(endsOn)}`;
  }
  if (startsOn) {
    return `Starts ${formatLocalDayShort(startsOn)}`;
  }
  if (endsOn) {
    return `Ends ${formatLocalDayShort(endsOn)}`;
  }
  return null;
}

export function formatChoreModeLabel(mode: ClientChoreMode): string {
  switch (mode) {
    case 'each':
      return 'Each does their own';
    case 'race':
      return 'First to finish';
    default:
      return assertNever(mode);
  }
}

export function formatChoreScheduleSummary(
  chore: Pick<
    ParentChoreItemClientView,
    'repeat' | 'days' | 'startsOn' | 'endsOn' | 'onceOn' | 'penaltyCents'
  >
): string {
  switch (chore.repeat) {
    case 'daily': {
      const bounds = formatDateBounds(chore.startsOn, chore.endsOn);
      return bounds ? `Every day · ${bounds}` : 'Every day';
    }
    case 'weekdays': {
      const bounds = formatDateBounds(chore.startsOn, chore.endsOn);
      return bounds ? `Weekdays · ${bounds}` : 'Weekdays';
    }
    case 'weekends': {
      const bounds = formatDateBounds(chore.startsOn, chore.endsOn);
      return bounds ? `Weekends · ${bounds}` : 'Weekends';
    }
    case 'custom': {
      const base = formatCustomDays(chore.days);
      const bounds = formatDateBounds(chore.startsOn, chore.endsOn);
      return bounds ? `${base} · ${bounds}` : base;
    }
    case 'once': {
      const parts = ['One time'];
      if (chore.onceOn) {
        parts.push(formatLocalDayShort(chore.onceOn));
      }
      if (chore.penaltyCents !== undefined && chore.penaltyCents > 0) {
        parts.push(`${formatUsdCents(chore.penaltyCents)} penalty if missed`);
      }
      return parts.join(' · ');
    }
    default:
      return assertNever(chore.repeat);
  }
}

export function formatPendingAssignmentNote(pending: ParentChorePendingChangeClientView): string {
  const kidNames = pending.kids.map((kid) => kid.name).join(', ');
  const modeLabel = formatChoreModeLabel(pending.mode);
  const details = kidNames.length > 0 ? `${modeLabel} · ${kidNames}` : modeLabel;
  return `Starting ${formatLocalDayShort(pending.effectiveFrom)}: ${details}`;
}
