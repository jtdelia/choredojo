import { assertValidIcon } from '../../icons';
import {
  addLocalDays,
  compareLocalDays,
  getLocalDayWeekday,
  parseLocalDay,
  type LocalDay
} from './local-day';
import { assertCents } from './money';
import type { ChoreMode, ChoreRepeat, Weekday } from './presets';

export const CHORE_NAME_MIN_LENGTH = 1;
export const CHORE_NAME_MAX_LENGTH = 60;
export const CHORE_REWARD_MIN_CENTS = 1;
export const CHORE_REWARD_MAX_CENTS = 10_000;
export const CHORE_REWARD_PRESET_CENTS = [25, 50, 75, 100] as const;
export const CHORE_PENALTY_MIN_CENTS = 0;
export const CHORE_PENALTY_MAX_CENTS = 10_000;

export const REQUEST_NAME_MIN_LENGTH = 1;
export const REQUEST_NAME_MAX_LENGTH = 60;
export const REQUEST_AMOUNT_MIN_CENTS = 1;
export const REQUEST_AMOUNT_MAX_CENTS = 10_000;

export const COMPLETION_REASON_MAX_LENGTH = 160;

export type RequestKind = 'want' | 'did';
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type CompletionStatus = 'pending' | 'approved' | 'sent_back';

export interface PendingChoreAssignment {
  effectiveFrom: LocalDay;
  mode: ChoreMode;
  kidIds: string[];
}

export interface EffectiveChoreAssignment {
  mode: ChoreMode;
  kidIds: string[];
}

export interface ChoreScheduleInput {
  id: string;
  name: string;
  icon: string;
  rewardCents: number;
  enabled: boolean;
  mode: ChoreMode;
  kidIds: readonly string[];
  repeat: ChoreRepeat;
  days: readonly Weekday[];
  startsOn?: LocalDay;
  endsOn?: LocalDay;
  onceOn?: LocalDay;
  penaltyCents?: number;
  archivedAt?: string;
  pendingAssignment?: PendingChoreAssignment;
}

export interface ChoreValidationInput {
  name: string;
  icon: string;
  rewardCents: number;
  enabled?: boolean;
  mode: ChoreMode;
  kidIds: readonly string[];
  repeat: ChoreRepeat;
  days?: readonly Weekday[];
  startsOn?: LocalDay;
  endsOn?: LocalDay;
  onceOn?: LocalDay;
  penaltyCents?: number;
}

export interface ValidatedChoreFields {
  name: string;
  icon: string;
  rewardCents: number;
  enabled: boolean;
  mode: ChoreMode;
  kidIds: string[];
  repeat: ChoreRepeat;
  days: Weekday[];
  startsOn?: LocalDay;
  endsOn?: LocalDay;
  onceOn?: LocalDay;
  penaltyCents?: number;
}

export interface RequestValidationInput {
  kind: RequestKind;
  name: string;
  icon: string;
  amountCents: number;
}

export interface ValidatedRequestFields {
  kind: RequestKind;
  name: string;
  icon: string;
  amountCents: number;
}

export interface MakeCompletionIdInput {
  choreId: string;
  mode: ChoreMode;
  kidId: string;
  date: LocalDay;
}

export interface CompletionLike {
  id: string;
  choreId: string;
  kidId: string;
  date: LocalDay;
  mode: ChoreMode;
  status: CompletionStatus;
  rewardCents: number;
  submittedAt: string;
  decidedAt?: string;
  decidedBy?: string;
  reason?: string;
}

export type KidChoreDayState =
  | {
      status: 'due';
      completionId: string;
      countsAsDue: true;
      canSubmit: true;
      canUndo: false;
    }
  | {
      status: 'pending';
      completionId: string;
      countsAsDue: true;
      canSubmit: false;
      canUndo: true;
      rewardCents: number;
      submittedAt: string;
    }
  | {
      status: 'approved';
      completionId: string;
      countsAsDue: true;
      canSubmit: false;
      canUndo: false;
      rewardCents: number;
      submittedAt: string;
      decidedAt?: string;
    }
  | {
      status: 'sent_back';
      completionId: string;
      countsAsDue: true;
      canSubmit: true;
      canUndo: false;
      rewardCents: number;
      submittedAt: string;
      decidedAt?: string;
      reason?: string;
    }
  | {
      status: 'taken_by_sibling';
      completionId: string;
      countsAsDue: false;
      canSubmit: false;
      canUndo: false;
      takenByKidId: string;
      takenByKidName: string;
      siblingStatus: 'pending' | 'approved';
    };

function assertNever(value: never): never {
  throw new Error(`Unexpected schedule variant: ${String(value)}`);
}

function validateName(value: string, label: string, maxLength: number): string {
  if (typeof value !== 'string') {
    throw new RangeError(`${label} is required.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new RangeError(`${label} is required.`);
  }
  if (trimmed.length > maxLength) {
    throw new RangeError(`${label} must be ${maxLength} characters or fewer.`);
  }
  return trimmed;
}

function validateKidIds(kidIds: readonly string[]): string[] {
  if (!Array.isArray(kidIds) || kidIds.length === 0) {
    throw new RangeError('At least one kid must be assigned.');
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const rawId of kidIds) {
    if (typeof rawId !== 'string' || rawId.trim().length === 0) {
      throw new RangeError('Assigned kid IDs must be non-empty strings.');
    }
    const id = rawId.trim();
    if (!seen.has(id)) {
      seen.add(id);
      normalized.push(id);
    }
  }
  if (normalized.length === 0) {
    throw new RangeError('At least one kid must be assigned.');
  }
  return normalized;
}

function validateMode(mode: ChoreMode, kidCount: number): ChoreMode {
  switch (mode) {
    case 'each':
      return 'each';
    case 'race':
      if (kidCount < 2) {
        throw new RangeError('First to finish mode requires at least 2 kids.');
      }
      return 'race';
    default:
      return assertNever(mode);
  }
}

function validateWeekdays(days: readonly Weekday[] | undefined): Weekday[] {
  if (!Array.isArray(days)) {
    return [];
  }
  const unique = new Set<Weekday>();
  for (const day of days) {
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6) {
      throw new RangeError(`Invalid weekday "${String(day)}": expected integer 0..6.`);
    }
    unique.add(day as Weekday);
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export function validateChoreInput(input: ChoreValidationInput): ValidatedChoreFields {
  const name = validateName(input.name, 'Chore name', CHORE_NAME_MAX_LENGTH);
  const icon = assertValidIcon(input.icon);

  assertCents(input.rewardCents);
  if (input.rewardCents < CHORE_REWARD_MIN_CENTS || input.rewardCents > CHORE_REWARD_MAX_CENTS) {
    throw new RangeError(
      `Reward must be between ${CHORE_REWARD_MIN_CENTS} and ${CHORE_REWARD_MAX_CENTS} cents.`
    );
  }

  const enabled = input.enabled ?? true;
  if (typeof enabled !== 'boolean') {
    throw new RangeError('Chore enabled flag must be a boolean.');
  }

  const kidIds = validateKidIds(input.kidIds);
  const mode = validateMode(input.mode, kidIds.length);
  const normalizedDays = validateWeekdays(input.days);

  switch (input.repeat) {
    case 'daily':
    case 'weekdays':
    case 'weekends':
    case 'custom': {
      if (input.onceOn !== undefined) {
        throw new RangeError('One-time date is only allowed for one-time chores.');
      }
      if (input.penaltyCents !== undefined) {
        throw new RangeError('Missed penalty is only allowed for one-time chores.');
      }
      if (input.repeat === 'custom' && normalizedDays.length === 0) {
        throw new RangeError('Custom repeating chores must include at least one weekday.');
      }

      const startsOn = input.startsOn !== undefined ? parseLocalDay(input.startsOn) : undefined;
      const endsOn = input.endsOn !== undefined ? parseLocalDay(input.endsOn) : undefined;
      if (
        startsOn !== undefined &&
        endsOn !== undefined &&
        compareLocalDays(startsOn, endsOn) > 0
      ) {
        throw new RangeError('Start date must be on or before end date.');
      }

      const validated: ValidatedChoreFields = {
        name,
        icon,
        rewardCents: input.rewardCents,
        enabled,
        mode,
        kidIds,
        repeat: input.repeat,
        days: input.repeat === 'custom' ? normalizedDays : []
      };
      if (startsOn !== undefined) {
        validated.startsOn = startsOn;
      }
      if (endsOn !== undefined) {
        validated.endsOn = endsOn;
      }
      return validated;
    }
    case 'once': {
      if (input.startsOn !== undefined || input.endsOn !== undefined) {
        throw new RangeError('Start and end dates are only allowed for repeating chores.');
      }
      if (input.onceOn === undefined) {
        throw new RangeError('One-time chores require a date.');
      }
      const onceOn = parseLocalDay(input.onceOn);

      let penaltyCents: number | undefined;
      if (input.penaltyCents !== undefined) {
        assertCents(input.penaltyCents);
        if (
          input.penaltyCents < CHORE_PENALTY_MIN_CENTS ||
          input.penaltyCents > CHORE_PENALTY_MAX_CENTS
        ) {
          throw new RangeError(
            `Missed penalty must be between ${CHORE_PENALTY_MIN_CENTS} and ${CHORE_PENALTY_MAX_CENTS} cents.`
          );
        }
        penaltyCents = input.penaltyCents;
      }

      const validated: ValidatedChoreFields = {
        name,
        icon,
        rewardCents: input.rewardCents,
        enabled,
        mode,
        kidIds,
        repeat: 'once',
        days: [],
        onceOn
      };
      if (penaltyCents !== undefined) {
        validated.penaltyCents = penaltyCents;
      }
      return validated;
    }
    default:
      return assertNever(input.repeat);
  }
}

export function validateRequestInput(input: RequestValidationInput): ValidatedRequestFields {
  switch (input.kind) {
    case 'want':
    case 'did':
      break;
    default:
      assertNever(input.kind);
  }

  const name = validateName(input.name, 'Request name', REQUEST_NAME_MAX_LENGTH);
  const icon = assertValidIcon(input.icon);
  assertCents(input.amountCents);
  if (
    input.amountCents < REQUEST_AMOUNT_MIN_CENTS ||
    input.amountCents > REQUEST_AMOUNT_MAX_CENTS
  ) {
    throw new RangeError(
      `Amount must be between ${REQUEST_AMOUNT_MIN_CENTS} and ${REQUEST_AMOUNT_MAX_CENTS} cents.`
    );
  }

  return {
    kind: input.kind,
    name,
    icon,
    amountCents: input.amountCents
  };
}

export function resolveChoreAssignmentForDay(
  chore: Pick<ChoreScheduleInput, 'mode' | 'kidIds' | 'pendingAssignment'>,
  day: LocalDay
): EffectiveChoreAssignment {
  parseLocalDay(day);

  if (
    chore.pendingAssignment !== undefined &&
    compareLocalDays(day, parseLocalDay(chore.pendingAssignment.effectiveFrom)) >= 0
  ) {
    return {
      mode: chore.pendingAssignment.mode,
      kidIds: [...chore.pendingAssignment.kidIds]
    };
  }

  return {
    mode: chore.mode,
    kidIds: [...chore.kidIds]
  };
}

function assignmentsEqual(a: EffectiveChoreAssignment, b: EffectiveChoreAssignment): boolean {
  if (a.mode !== b.mode || a.kidIds.length !== b.kidIds.length) {
    return false;
  }
  const setA = new Set(a.kidIds);
  for (const id of b.kidIds) {
    if (!setA.has(id)) {
      return false;
    }
  }
  return true;
}

export function computeNextAssignmentUpdate(
  current: Pick<ChoreScheduleInput, 'mode' | 'kidIds' | 'pendingAssignment'>,
  next: { mode: ChoreMode; kidIds: readonly string[] },
  today: LocalDay
): {
  mode: ChoreMode;
  kidIds: string[];
  pendingAssignment: PendingChoreAssignment | undefined;
} {
  const validToday = parseLocalDay(today);
  const nextKidIds = validateKidIds(next.kidIds);
  const nextMode = validateMode(next.mode, nextKidIds.length);
  const activeToday = resolveChoreAssignmentForDay(current, validToday);
  const nextAssignment: EffectiveChoreAssignment = { mode: nextMode, kidIds: nextKidIds };

  if (assignmentsEqual(activeToday, nextAssignment)) {
    return {
      mode: activeToday.mode,
      kidIds: activeToday.kidIds,
      pendingAssignment: undefined
    };
  }

  return {
    mode: activeToday.mode,
    kidIds: activeToday.kidIds,
    pendingAssignment: {
      effectiveFrom: addLocalDays(validToday, 1),
      mode: nextMode,
      kidIds: nextKidIds
    }
  };
}

export function isChoreDueOnDay(chore: ChoreScheduleInput, day: LocalDay): boolean {
  const validDay = parseLocalDay(day);

  if (chore.archivedAt !== undefined && chore.archivedAt !== '') {
    return false;
  }
  if (!chore.enabled) {
    return false;
  }

  switch (chore.repeat) {
    case 'once':
      return chore.onceOn !== undefined && compareLocalDays(validDay, chore.onceOn) === 0;
    case 'daily':
    case 'weekdays':
    case 'weekends':
    case 'custom': {
      if (chore.startsOn !== undefined && compareLocalDays(validDay, chore.startsOn) < 0) {
        return false;
      }
      if (chore.endsOn !== undefined && compareLocalDays(validDay, chore.endsOn) > 0) {
        return false;
      }

      const weekday = getLocalDayWeekday(validDay);
      switch (chore.repeat) {
        case 'daily':
          return true;
        case 'weekdays':
          return weekday >= 1 && weekday <= 5;
        case 'weekends':
          return weekday === 0 || weekday === 6;
        case 'custom':
          return chore.days.includes(weekday);
        default:
          return assertNever(chore.repeat);
      }
    }
    default:
      return assertNever(chore.repeat);
  }
}

export function isChoreAssignedToKidOnDay(
  chore: Pick<ChoreScheduleInput, 'mode' | 'kidIds' | 'pendingAssignment'>,
  kidId: string,
  day: LocalDay
): boolean {
  return resolveChoreAssignmentForDay(chore, day).kidIds.includes(kidId);
}

export function isChoreDueForKidOnDay(
  chore: ChoreScheduleInput,
  kidId: string,
  day: LocalDay
): boolean {
  return isChoreDueOnDay(chore, day) && isChoreAssignedToKidOnDay(chore, kidId, day);
}

export function makeCompletionId(input: MakeCompletionIdInput): string {
  const choreId = typeof input.choreId === 'string' ? input.choreId.trim() : '';
  if (choreId.length === 0) {
    throw new RangeError('choreId is required to build a completion ID.');
  }
  const date = parseLocalDay(input.date);

  switch (input.mode) {
    case 'each': {
      const kidId = typeof input.kidId === 'string' ? input.kidId.trim() : '';
      if (kidId.length === 0) {
        throw new RangeError('kidId is required to build a completion ID in each mode.');
      }
      return `${choreId}_${kidId}_${date}`;
    }
    case 'race':
      return `${choreId}_race_${date}`;
    default:
      return assertNever(input.mode);
  }
}

function toOwnCompletionState(
  completion: CompletionLike,
  dueForKid: boolean
): KidChoreDayState | null {
  switch (completion.status) {
    case 'pending':
      return {
        status: 'pending',
        completionId: completion.id,
        countsAsDue: true,
        canSubmit: false,
        canUndo: true,
        rewardCents: completion.rewardCents,
        submittedAt: completion.submittedAt
      };
    case 'approved': {
      const state: KidChoreDayState = {
        status: 'approved',
        completionId: completion.id,
        countsAsDue: true,
        canSubmit: false,
        canUndo: false,
        rewardCents: completion.rewardCents,
        submittedAt: completion.submittedAt
      };
      if (completion.decidedAt !== undefined) {
        state.decidedAt = completion.decidedAt;
      }
      return state;
    }
    case 'sent_back': {
      if (!dueForKid) {
        return null;
      }
      const state: KidChoreDayState = {
        status: 'sent_back',
        completionId: completion.id,
        countsAsDue: true,
        canSubmit: true,
        canUndo: false,
        rewardCents: completion.rewardCents,
        submittedAt: completion.submittedAt
      };
      if (completion.decidedAt !== undefined) {
        state.decidedAt = completion.decidedAt;
      }
      if (completion.reason !== undefined) {
        state.reason = completion.reason;
      }
      return state;
    }
    default:
      return assertNever(completion.status);
  }
}

export function computeKidChoreDayState(
  chore: ChoreScheduleInput,
  kidId: string,
  day: LocalDay,
  completion: CompletionLike | null,
  resolveKidName?: (kidId: string) => string
): KidChoreDayState | null {
  const validDay = parseLocalDay(day);
  const effective = resolveChoreAssignmentForDay(chore, validDay);
  const dueForKid = isChoreDueOnDay(chore, validDay) && effective.kidIds.includes(kidId);
  const expectedCompletionId = makeCompletionId({
    choreId: chore.id,
    mode: effective.mode,
    kidId,
    date: validDay
  });

  const matchingCompletion =
    completion !== null && completion.choreId === chore.id && completion.date === validDay
      ? completion
      : null;

  switch (effective.mode) {
    case 'each': {
      if (matchingCompletion !== null && matchingCompletion.kidId === kidId) {
        return toOwnCompletionState(matchingCompletion, dueForKid);
      }
      if (!dueForKid) {
        return null;
      }
      return {
        status: 'due',
        completionId: expectedCompletionId,
        countsAsDue: true,
        canSubmit: true,
        canUndo: false
      };
    }
    case 'race': {
      if (matchingCompletion !== null) {
        if (matchingCompletion.kidId === kidId) {
          return toOwnCompletionState(matchingCompletion, dueForKid);
        }
        if (!dueForKid) {
          return null;
        }
        switch (matchingCompletion.status) {
          case 'pending':
          case 'approved':
            return {
              status: 'taken_by_sibling',
              completionId: matchingCompletion.id,
              countsAsDue: false,
              canSubmit: false,
              canUndo: false,
              takenByKidId: matchingCompletion.kidId,
              takenByKidName: resolveKidName
                ? resolveKidName(matchingCompletion.kidId)
                : matchingCompletion.kidId,
              siblingStatus: matchingCompletion.status
            };
          case 'sent_back':
            return {
              status: 'due',
              completionId: expectedCompletionId,
              countsAsDue: true,
              canSubmit: true,
              canUndo: false
            };
          default:
            return assertNever(matchingCompletion.status);
        }
      }

      if (!dueForKid) {
        return null;
      }
      return {
        status: 'due',
        completionId: expectedCompletionId,
        countsAsDue: true,
        canSubmit: true,
        canUndo: false
      };
    }
    default:
      return assertNever(effective.mode);
  }
}
