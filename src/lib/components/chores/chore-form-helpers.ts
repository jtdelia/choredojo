import type { AccentColorId } from '$lib/appearance';
import { formatUsdCents } from '$lib/components/ui';
import { isValidIcon } from '$lib/icons';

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

export interface ChorePrefillHabitClientView {
  id: string;
  name: string;
  icon: string;
  kidId: string | null;
  kidName: string | null;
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

function isValidLocalDayString(raw: string): boolean {
  const match = LOCAL_DAY_PATTERN.exec(raw);
  if (!match) {
    return false;
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

export function validateChoreCreateInput(
  input: ParsedChoreCreateInput
): { ok: true; input: ParsedChoreCreateInput } | { ok: false; error: string } {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length === 0) {
    return { ok: false, error: 'Chore name is required.' };
  }
  if (name.length > CHORE_NAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `Chore name must be ${CHORE_NAME_MAX_LENGTH} characters or fewer.`
    };
  }

  const icon = typeof input.icon === 'string' ? input.icon.trim() : '';
  if (!isValidIcon(icon)) {
    return { ok: false, error: 'Icon must be a curated icon ID or a single emoji.' };
  }

  if (
    typeof input.rewardCents !== 'number' ||
    !Number.isSafeInteger(input.rewardCents) ||
    input.rewardCents < CHORE_REWARD_MIN_CENTS ||
    input.rewardCents > CHORE_REWARD_MAX_CENTS
  ) {
    return {
      ok: false,
      error: `Reward must be between ${formatUsdCents(CHORE_REWARD_MIN_CENTS)} and ${formatUsdCents(CHORE_REWARD_MAX_CENTS)}.`
    };
  }

  if (!Array.isArray(input.kidIds) || input.kidIds.length === 0) {
    return { ok: false, error: 'At least one kid must be assigned.' };
  }
  const seenKids = new Set<string>();
  const kidIds: string[] = [];
  for (const rawKidId of input.kidIds) {
    if (typeof rawKidId !== 'string' || rawKidId.trim().length === 0) {
      return { ok: false, error: 'Assigned kid IDs must be non-empty strings.' };
    }
    const kidId = rawKidId.trim();
    if (!seenKids.has(kidId)) {
      seenKids.add(kidId);
      kidIds.push(kidId);
    }
  }
  if (kidIds.length === 0) {
    return { ok: false, error: 'At least one kid must be assigned.' };
  }

  const parsedMode = parseMode(input.mode);
  if (!parsedMode.ok) {
    return parsedMode;
  }
  if (parsedMode.mode === 'race' && kidIds.length < 2) {
    return { ok: false, error: 'First to finish mode requires at least 2 kids.' };
  }

  const parsedRepeat = parseRepeat(input.repeat);
  if (!parsedRepeat.ok) {
    return parsedRepeat;
  }
  const repeat = parsedRepeat.repeat;

  const uniqueDays = new Set<ClientWeekday>();
  if (Array.isArray(input.days)) {
    for (const day of input.days) {
      if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6) {
        return { ok: false, error: 'Selected days must be valid weekdays.' };
      }
      uniqueDays.add(day as ClientWeekday);
    }
  }
  const normalizedDays = Array.from(uniqueDays).sort((a, b) => a - b);

  switch (repeat) {
    case 'daily':
    case 'weekdays':
    case 'weekends':
    case 'custom': {
      if (input.onceOn !== undefined) {
        return { ok: false, error: 'One-time date is only allowed for one-time chores.' };
      }
      if (input.penaltyCents !== undefined) {
        return { ok: false, error: 'Missed penalty is only allowed for one-time chores.' };
      }
      if (repeat === 'custom' && normalizedDays.length === 0) {
        return { ok: false, error: 'Custom repeating chores must include at least one weekday.' };
      }

      const startsOn =
        typeof input.startsOn === 'string' && input.startsOn.trim().length > 0
          ? input.startsOn.trim()
          : undefined;
      const endsOn =
        typeof input.endsOn === 'string' && input.endsOn.trim().length > 0
          ? input.endsOn.trim()
          : undefined;
      if (startsOn !== undefined && !isValidLocalDayString(startsOn)) {
        return { ok: false, error: 'Starts on must be a valid calendar date (YYYY-MM-DD).' };
      }
      if (endsOn !== undefined && !isValidLocalDayString(endsOn)) {
        return { ok: false, error: 'Ends on must be a valid calendar date (YYYY-MM-DD).' };
      }
      if (startsOn !== undefined && endsOn !== undefined && startsOn > endsOn) {
        return { ok: false, error: 'Start date must be on or before end date.' };
      }

      const validated: ParsedChoreCreateInput = {
        name,
        icon,
        rewardCents: input.rewardCents,
        mode: parsedMode.mode,
        kidIds,
        repeat,
        days: repeat === 'custom' ? normalizedDays : []
      };
      if (startsOn !== undefined) {
        validated.startsOn = startsOn;
      }
      if (endsOn !== undefined) {
        validated.endsOn = endsOn;
      }
      return { ok: true, input: validated };
    }
    case 'once': {
      if (input.startsOn !== undefined || input.endsOn !== undefined) {
        return { ok: false, error: 'Start and end dates are only allowed for repeating chores.' };
      }
      const onceOn = typeof input.onceOn === 'string' ? input.onceOn.trim() : '';
      if (onceOn.length === 0) {
        return { ok: false, error: 'One-time chores require a date.' };
      }
      if (!isValidLocalDayString(onceOn)) {
        return { ok: false, error: 'On this date must be a valid calendar date (YYYY-MM-DD).' };
      }

      let penaltyCents: number | undefined;
      if (input.penaltyCents !== undefined) {
        if (
          typeof input.penaltyCents !== 'number' ||
          !Number.isSafeInteger(input.penaltyCents) ||
          input.penaltyCents < CHORE_PENALTY_MIN_CENTS ||
          input.penaltyCents > CHORE_PENALTY_MAX_CENTS
        ) {
          return {
            ok: false,
            error: `Penalty if missed must be between ${formatUsdCents(CHORE_PENALTY_MIN_CENTS)} and ${formatUsdCents(CHORE_PENALTY_MAX_CENTS)}.`
          };
        }
        penaltyCents = input.penaltyCents;
      }

      const validated: ParsedChoreCreateInput = {
        name,
        icon,
        rewardCents: input.rewardCents,
        mode: parsedMode.mode,
        kidIds,
        repeat: 'once',
        days: [],
        onceOn
      };
      if (penaltyCents !== undefined) {
        validated.penaltyCents = penaltyCents;
      }
      return { ok: true, input: validated };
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
