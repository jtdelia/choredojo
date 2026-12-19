import {
  ACCENT_COLOR_IDS,
  assertValidAccentColor,
  assertValidBeltLadder,
  cloneDefaultBeltLadder,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_VAULT_PCT,
  isValidBeltId,
  isValidRolloverJobStep,
  isValidWeekday,
  normalizeEmail,
  parseLocalDay,
  type AccentColorId,
  type BeltId,
  type BeltStep,
  type CashoutStatus,
  type ChoreMode,
  type ChoreRepeat,
  type CompletionStatus,
  type DayRecord,
  type DayRecordItem,
  type DayRecordItemOutcome,
  type DayRecordItemSource,
  type LedgerEntryKind,
  type LedgerPlace,
  type RequestKind,
  type RequestStatus,
  type RolloverJobStep,
  type SessionKind,
  type Weekday
} from '$lib/server/domain';
import {
  FAMILY_DOC_PATH,
  StoreError,
  type ApprovalCelebrationPayload,
  type CashoutRecord,
  type CelebrationKind,
  type CelebrationRecord,
  type ChoreRecord,
  type CompletionRecord,
  type CreateMemberInput,
  type DeviceLinkRecord,
  type FamilyRecord,
  type GoalRecord,
  type HabitCheckRecord,
  type HabitRecord,
  type JobRunRecord,
  type LedgerEntryRecord,
  type MemberAllowance,
  type MemberRecord,
  type RequestRecord,
  type SessionRecord
} from './types';

export { DEFAULT_VAULT_PCT };

export const VALID_LEDGER_KINDS = new Set<LedgerEntryKind>([
  'chore_reward',
  'request_reward',
  'allowance',
  'cashout',
  'vault_deposit',
  'vault_release',
  'vault_payout',
  'goal_deposit',
  'goal_transfer_in',
  'goal_transfer_out',
  'goal_payout',
  'penalty',
  'parent_adjustment'
]);

function assertNever(value: never): never {
  throw new Error(`Unexpected store variant: ${String(value)}`);
}

export function pickUnusedAccentColorFromMembers(members: readonly MemberRecord[]): AccentColorId {
  const used = new Set(members.map((member) => member.color));
  for (const color of ACCENT_COLOR_IDS) {
    if (!used.has(color)) {
      return color;
    }
  }
  return DEFAULT_ACCENT_COLOR;
}

export function parseBeltLadder(raw: unknown): BeltStep[] {
  if (raw === undefined) {
    return cloneDefaultBeltLadder();
  }
  if (!Array.isArray(raw)) {
    throw new StoreError(
      'invalid_document',
      `Invalid ${FAMILY_DOC_PATH}: "beltLadder" must be an array.`
    );
  }
  const steps = raw.map((entry) => {
    const record = entry as Record<string, unknown>;
    return {
      id: record?.id as BeltId,
      name: record?.name as string,
      minPerfectDays: record?.minPerfectDays as number
    };
  });
  assertValidBeltLadder(steps);
  return steps;
}

export function parseFamilyRecord(data: Record<string, unknown>): FamilyRecord {
  const { name, timezone, rev, beltLadder, lastRolledOverDate, createdAt } = data;
  if (typeof name !== 'string' || name.trim() === '') {
    throw new Error(`Invalid ${FAMILY_DOC_PATH} document: "name" must be a non-empty string.`);
  }
  if (typeof timezone !== 'string' || timezone.trim() === '') {
    throw new Error(`Invalid ${FAMILY_DOC_PATH} document: "timezone" must be a non-empty string.`);
  }
  if (typeof rev !== 'number' || !Number.isInteger(rev) || rev < 0) {
    throw new Error(`Invalid ${FAMILY_DOC_PATH} document: "rev" must be a non-negative integer.`);
  }

  const record: FamilyRecord = {
    name,
    timezone,
    rev,
    beltLadder: parseBeltLadder(beltLadder)
  };

  if (typeof lastRolledOverDate === 'string' && lastRolledOverDate.trim() !== '') {
    record.lastRolledOverDate = parseLocalDay(lastRolledOverDate);
  }
  if (typeof createdAt === 'string' && createdAt.trim() !== '') {
    record.createdAt = createdAt;
  }

  return record;
}

export function serializeFamilyRecord(record: FamilyRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    name: record.name,
    timezone: record.timezone,
    rev: record.rev,
    beltLadder: record.beltLadder.map((step) => ({
      id: step.id,
      name: step.name,
      minPerfectDays: step.minPerfectDays
    }))
  };
  if (record.lastRolledOverDate !== undefined) {
    doc.lastRolledOverDate = record.lastRolledOverDate;
  }
  if (record.createdAt !== undefined) {
    doc.createdAt = record.createdAt;
  }
  return doc;
}

export function normalizeMemberAllowance(
  raw: MemberAllowance | Record<string, unknown> | null | undefined
): MemberAllowance {
  if (!raw || typeof raw !== 'object') {
    return { cents: 0 };
  }
  const candidate = raw as { cents?: unknown; payday?: unknown };
  const cents =
    typeof candidate.cents === 'number' &&
    Number.isSafeInteger(candidate.cents) &&
    candidate.cents > 0
      ? candidate.cents
      : 0;
  if (cents === 0) {
    return { cents: 0 };
  }
  if (isValidWeekday(candidate.payday)) {
    return { cents, payday: candidate.payday };
  }
  return { cents };
}

export function parseMemberRecord(id: string, data: Record<string, unknown>): MemberRecord {
  const role = data.role;
  if (role !== 'parent' && role !== 'kid') {
    throw new StoreError(
      'invalid_document',
      `Invalid members/${id}: "role" must be parent or kid.`
    );
  }
  if (typeof data.name !== 'string' || data.name.trim() === '') {
    throw new StoreError('invalid_document', `Invalid members/${id}: "name" must be non-empty.`);
  }
  const color: AccentColorId =
    typeof data.color === 'string' ? assertValidAccentColor(data.color) : DEFAULT_ACCENT_COLOR;
  const avatar = typeof data.avatar === 'string' ? data.avatar : '';
  const pinHash = typeof data.pinHash === 'string' ? data.pinHash : '';
  const pinFails =
    typeof data.pinFails === 'number' && Number.isInteger(data.pinFails) && data.pinFails >= 0
      ? data.pinFails
      : 0;
  const pinLockedUntil = typeof data.pinLockedUntil === 'string' ? data.pinLockedUntil : null;
  const pinLockedPermanent = data.pinLockedPermanent === true;
  const celebrationsOn = data.celebrationsOn !== false;

  const allowance = normalizeMemberAllowance(
    data.allowance as Record<string, unknown> | null | undefined
  );

  const rawStreak = (data.streak ?? {}) as Record<string, unknown>;
  const streak = {
    current:
      typeof rawStreak.current === 'number' && Number.isInteger(rawStreak.current)
        ? rawStreak.current
        : 0,
    best:
      typeof rawStreak.best === 'number' && Number.isInteger(rawStreak.best) ? rawStreak.best : 0
  };

  const belt: BeltId =
    typeof data.belt === 'string' && isValidBeltId(data.belt) ? data.belt : 'white';

  const badges: Record<string, string> = {};
  if (data.badges && typeof data.badges === 'object' && !Array.isArray(data.badges)) {
    for (const [key, value] of Object.entries(data.badges as Record<string, unknown>)) {
      if (typeof value === 'string') {
        badges[key] = value;
      }
    }
  }

  const record: MemberRecord = {
    id,
    role,
    name: data.name,
    color,
    avatar,
    pinHash,
    pinFails,
    pinLockedUntil,
    pinLockedPermanent,
    celebrationsOn,
    allowance,
    vaultPct:
      typeof data.vaultPct === 'number' && Number.isSafeInteger(data.vaultPct)
        ? data.vaultPct
        : DEFAULT_VAULT_PCT,
    minCashoutCents:
      typeof data.minCashoutCents === 'number' && Number.isSafeInteger(data.minCashoutCents)
        ? data.minCashoutCents
        : 0,
    allowNegative: data.allowNegative === true,
    habitIds: Array.isArray(data.habitIds)
      ? data.habitIds.filter((item): item is string => typeof item === 'string')
      : [],
    spendableCents:
      typeof data.spendableCents === 'number' && Number.isSafeInteger(data.spendableCents)
        ? data.spendableCents
        : 0,
    vaultCents:
      typeof data.vaultCents === 'number' && Number.isSafeInteger(data.vaultCents)
        ? data.vaultCents
        : 0,
    streak,
    perfectDays:
      typeof data.perfectDays === 'number' && Number.isInteger(data.perfectDays)
        ? data.perfectDays
        : 0,
    belt,
    badges,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : ''
  };

  if (typeof data.age === 'number' && Number.isInteger(data.age)) {
    record.age = data.age;
  }
  if (typeof data.email === 'string' && data.email.trim() !== '') {
    record.email = normalizeEmail(data.email);
  }
  if (typeof data.archivedAt === 'string' && data.archivedAt.trim() !== '') {
    record.archivedAt = data.archivedAt;
  }

  return record;
}

export function buildNewMemberRecord(id: string, input: CreateMemberInput): MemberRecord {
  const allowance = normalizeMemberAllowance(input.allowance);

  const record: MemberRecord = {
    id,
    role: input.role,
    name: input.name,
    color: input.color,
    avatar: input.avatar,
    pinHash: input.pinHash,
    pinFails: 0,
    pinLockedUntil: null,
    pinLockedPermanent: false,
    celebrationsOn: input.celebrationsOn ?? true,
    allowance,
    vaultPct: input.vaultPct ?? DEFAULT_VAULT_PCT,
    minCashoutCents: input.minCashoutCents ?? 0,
    allowNegative: input.allowNegative ?? false,
    habitIds: [],
    spendableCents: 0,
    vaultCents: 0,
    streak: { current: 0, best: 0 },
    perfectDays: 0,
    belt: 'white',
    badges: {},
    createdAt: input.createdAt
  };

  if (input.age !== undefined) {
    record.age = input.age;
  }
  if (input.email !== undefined && input.email.trim() !== '') {
    record.email = normalizeEmail(input.email);
  }

  return record;
}

export function serializeMemberRecord(record: MemberRecord): Record<string, unknown> {
  const normalizedAllowance = normalizeMemberAllowance(record.allowance);
  const allowance: Record<string, unknown> = { cents: normalizedAllowance.cents };
  if (normalizedAllowance.payday !== undefined) {
    allowance.payday = normalizedAllowance.payday;
  }

  const doc: Record<string, unknown> = {
    role: record.role,
    name: record.name,
    color: record.color,
    avatar: record.avatar,
    pinHash: record.pinHash,
    pinFails: record.pinFails,
    pinLockedUntil: record.pinLockedUntil,
    pinLockedPermanent: record.pinLockedPermanent,
    celebrationsOn: record.celebrationsOn,
    allowance,
    vaultPct: record.vaultPct,
    minCashoutCents: record.minCashoutCents,
    allowNegative: record.allowNegative,
    habitIds: [...record.habitIds],
    spendableCents: record.spendableCents,
    vaultCents: record.vaultCents,
    streak: { current: record.streak.current, best: record.streak.best },
    perfectDays: record.perfectDays,
    belt: record.belt,
    badges: { ...record.badges },
    createdAt: record.createdAt
  };

  if (record.age !== undefined) {
    doc.age = record.age;
  }
  if (record.email !== undefined) {
    doc.email = record.email;
  }
  if (record.archivedAt !== undefined) {
    doc.archivedAt = record.archivedAt;
  }

  return doc;
}

export function parseChoreRecord(id: string, data: Record<string, unknown>): ChoreRecord {
  const mode: ChoreMode = data.mode === 'race' ? 'race' : 'each';
  const repeat: ChoreRepeat =
    data.repeat === 'daily' ||
    data.repeat === 'weekdays' ||
    data.repeat === 'weekends' ||
    data.repeat === 'custom' ||
    data.repeat === 'once'
      ? data.repeat
      : 'daily';

  const record: ChoreRecord = {
    id,
    name: typeof data.name === 'string' ? data.name : '',
    icon: typeof data.icon === 'string' ? data.icon : '',
    rewardCents: typeof data.rewardCents === 'number' ? data.rewardCents : 0,
    enabled: data.enabled !== false,
    mode,
    kidIds: Array.isArray(data.kidIds)
      ? data.kidIds.filter((item): item is string => typeof item === 'string')
      : [],
    repeat,
    days: Array.isArray(data.days)
      ? data.days.filter(
          (item): item is Weekday =>
            typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= 6
        )
      : []
  };

  if (typeof data.startsOn === 'string' && data.startsOn !== '') {
    record.startsOn = parseLocalDay(data.startsOn);
  }
  if (typeof data.endsOn === 'string' && data.endsOn !== '') {
    record.endsOn = parseLocalDay(data.endsOn);
  }
  if (typeof data.onceOn === 'string' && data.onceOn !== '') {
    record.onceOn = parseLocalDay(data.onceOn);
  }
  if (typeof data.penaltyCents === 'number' && Number.isSafeInteger(data.penaltyCents)) {
    record.penaltyCents = data.penaltyCents;
  }
  if (
    data.pendingAssignment &&
    typeof data.pendingAssignment === 'object' &&
    !Array.isArray(data.pendingAssignment)
  ) {
    const rawPending = data.pendingAssignment as Record<string, unknown>;
    if (typeof rawPending.effectiveFrom === 'string' && rawPending.effectiveFrom !== '') {
      const pendingMode: ChoreMode = rawPending.mode === 'race' ? 'race' : 'each';
      const pendingKidIds = Array.isArray(rawPending.kidIds)
        ? rawPending.kidIds.filter((item): item is string => typeof item === 'string')
        : [];
      record.pendingAssignment = {
        effectiveFrom: parseLocalDay(rawPending.effectiveFrom),
        mode: pendingMode,
        kidIds: pendingKidIds
      };
    }
  }
  if (typeof data.archivedAt === 'string' && data.archivedAt !== '') {
    record.archivedAt = data.archivedAt;
  }

  return record;
}

export function serializeChoreRecord(record: ChoreRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    name: record.name,
    icon: record.icon,
    rewardCents: record.rewardCents,
    enabled: record.enabled,
    mode: record.mode,
    kidIds: [...record.kidIds],
    repeat: record.repeat,
    days: [...record.days]
  };
  if (record.startsOn !== undefined) {
    doc.startsOn = record.startsOn;
  }
  if (record.endsOn !== undefined) {
    doc.endsOn = record.endsOn;
  }
  if (record.onceOn !== undefined) {
    doc.onceOn = record.onceOn;
  }
  if (record.penaltyCents !== undefined) {
    doc.penaltyCents = record.penaltyCents;
  }
  if (record.pendingAssignment !== undefined) {
    doc.pendingAssignment = {
      effectiveFrom: record.pendingAssignment.effectiveFrom,
      mode: record.pendingAssignment.mode,
      kidIds: [...record.pendingAssignment.kidIds]
    };
  }
  if (record.archivedAt !== undefined) {
    doc.archivedAt = record.archivedAt;
  }
  return doc;
}

export function parseCompletionRecord(id: string, data: Record<string, unknown>): CompletionRecord {
  if (typeof data.choreId !== 'string' || data.choreId.trim() === '') {
    throw new StoreError('invalid_document', `Invalid completions/${id}: "choreId" is required.`);
  }
  if (typeof data.kidId !== 'string' || data.kidId.trim() === '') {
    throw new StoreError('invalid_document', `Invalid completions/${id}: "kidId" is required.`);
  }
  if (typeof data.date !== 'string' || data.date.trim() === '') {
    throw new StoreError('invalid_document', `Invalid completions/${id}: "date" is required.`);
  }
  const mode: ChoreMode = data.mode === 'race' ? 'race' : 'each';
  const rawStatus = data.status;
  if (rawStatus !== 'pending' && rawStatus !== 'approved' && rawStatus !== 'sent_back') {
    throw new StoreError(
      'invalid_document',
      `Invalid completions/${id}: "status" must be pending, approved, or sent_back.`
    );
  }
  const rewardCents =
    typeof data.rewardCents === 'number' && Number.isSafeInteger(data.rewardCents)
      ? data.rewardCents
      : 0;

  const record: CompletionRecord = {
    id,
    choreId: data.choreId,
    kidId: data.kidId,
    date: parseLocalDay(data.date),
    mode,
    status: rawStatus as CompletionStatus,
    rewardCents,
    submittedAt: typeof data.submittedAt === 'string' ? data.submittedAt : ''
  };
  if (
    typeof data.penaltyCents === 'number' &&
    Number.isSafeInteger(data.penaltyCents) &&
    data.penaltyCents > 0
  ) {
    record.penaltyCents = data.penaltyCents;
  }
  if (typeof data.decidedAt === 'string' && data.decidedAt !== '') {
    record.decidedAt = data.decidedAt;
  }
  if (typeof data.decidedBy === 'string' && data.decidedBy !== '') {
    record.decidedBy = data.decidedBy;
  }
  if (typeof data.reason === 'string' && data.reason !== '') {
    record.reason = data.reason;
  }
  if (data.cannotRedo === true) {
    record.cannotRedo = true;
  }
  return record;
}

export function serializeCompletionRecord(record: CompletionRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    choreId: record.choreId,
    kidId: record.kidId,
    date: record.date,
    mode: record.mode,
    status: record.status,
    rewardCents: record.rewardCents,
    submittedAt: record.submittedAt
  };
  if (record.penaltyCents !== undefined && record.penaltyCents > 0) {
    doc.penaltyCents = record.penaltyCents;
  }
  if (record.decidedAt !== undefined) {
    doc.decidedAt = record.decidedAt;
  }
  if (record.decidedBy !== undefined) {
    doc.decidedBy = record.decidedBy;
  }
  if (record.reason !== undefined) {
    doc.reason = record.reason;
  }
  if (record.cannotRedo === true) {
    doc.cannotRedo = true;
  }
  return doc;
}

export function parseRequestRecord(id: string, data: Record<string, unknown>): RequestRecord {
  if (typeof data.kidId !== 'string' || data.kidId.trim() === '') {
    throw new StoreError('invalid_document', `Invalid requests/${id}: "kidId" is required.`);
  }
  const rawKind = data.kind;
  if (rawKind !== 'want' && rawKind !== 'did') {
    throw new StoreError('invalid_document', `Invalid requests/${id}: "kind" must be want or did.`);
  }
  const rawStatus = data.status;
  if (
    rawStatus !== 'pending' &&
    rawStatus !== 'approved' &&
    rawStatus !== 'rejected' &&
    rawStatus !== 'cancelled'
  ) {
    throw new StoreError('invalid_document', `Invalid requests/${id}: invalid "status".`);
  }

  const record: RequestRecord = {
    id,
    kidId: data.kidId,
    kind: rawKind as RequestKind,
    name: typeof data.name === 'string' ? data.name : '',
    icon: typeof data.icon === 'string' ? data.icon : '',
    amountCents:
      typeof data.amountCents === 'number' && Number.isSafeInteger(data.amountCents)
        ? data.amountCents
        : 0,
    status: rawStatus as RequestStatus,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : ''
  };
  if (typeof data.decidedAt === 'string' && data.decidedAt !== '') {
    record.decidedAt = data.decidedAt;
  }
  if (typeof data.decidedBy === 'string' && data.decidedBy !== '') {
    record.decidedBy = data.decidedBy;
  }
  if (
    typeof data.approvedAmountCents === 'number' &&
    Number.isSafeInteger(data.approvedAmountCents)
  ) {
    record.approvedAmountCents = data.approvedAmountCents;
  }
  if (typeof data.createdChoreId === 'string' && data.createdChoreId !== '') {
    record.createdChoreId = data.createdChoreId;
  }
  return record;
}

export function serializeRequestRecord(record: RequestRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    kidId: record.kidId,
    kind: record.kind,
    name: record.name,
    icon: record.icon,
    amountCents: record.amountCents,
    status: record.status,
    createdAt: record.createdAt
  };
  if (record.decidedAt !== undefined) {
    doc.decidedAt = record.decidedAt;
  }
  if (record.decidedBy !== undefined) {
    doc.decidedBy = record.decidedBy;
  }
  if (record.approvedAmountCents !== undefined) {
    doc.approvedAmountCents = record.approvedAmountCents;
  }
  if (record.createdChoreId !== undefined) {
    doc.createdChoreId = record.createdChoreId;
  }
  return doc;
}

export function parseLedgerEntryRecord(
  id: string,
  data: Record<string, unknown>
): LedgerEntryRecord {
  if (typeof data.kidId !== 'string' || data.kidId.trim() === '') {
    throw new StoreError('invalid_document', `Invalid ledger/${id}: "kidId" is required.`);
  }
  const rawPlace = data.place;
  if (rawPlace !== 'spendable' && rawPlace !== 'vault' && rawPlace !== 'goal') {
    throw new StoreError(
      'invalid_document',
      `Invalid ledger/${id}: "place" must be spendable, vault, or goal.`
    );
  }
  if (typeof data.amountCents !== 'number' || !Number.isSafeInteger(data.amountCents)) {
    throw new StoreError(
      'invalid_document',
      `Invalid ledger/${id}: "amountCents" must be a safe integer.`
    );
  }
  const rawKind = data.kind;
  if (typeof rawKind !== 'string' || !VALID_LEDGER_KINDS.has(rawKind as LedgerEntryKind)) {
    throw new StoreError('invalid_document', `Invalid ledger/${id}: invalid "kind".`);
  }

  const record: LedgerEntryRecord = {
    id,
    kidId: data.kidId,
    place: rawPlace as LedgerPlace,
    amountCents: data.amountCents,
    kind: rawKind as LedgerEntryKind,
    at: typeof data.at === 'string' ? data.at : ''
  };
  if (typeof data.goalId === 'string' && data.goalId !== '') {
    record.goalId = data.goalId;
  }
  if (typeof data.refId === 'string' && data.refId !== '') {
    record.refId = data.refId;
  }
  if (typeof data.note === 'string' && data.note !== '') {
    record.note = data.note;
  }
  if (typeof data.by === 'string' && data.by !== '') {
    record.by = data.by;
  }
  return record;
}

export function serializeLedgerEntryRecord(record: LedgerEntryRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    kidId: record.kidId,
    place: record.place,
    amountCents: record.amountCents,
    kind: record.kind,
    at: record.at
  };
  if (record.goalId !== undefined) {
    doc.goalId = record.goalId;
  }
  if (record.refId !== undefined) {
    doc.refId = record.refId;
  }
  if (record.note !== undefined) {
    doc.note = record.note;
  }
  if (record.by !== undefined) {
    doc.by = record.by;
  }
  return doc;
}

export function parseGoalRecord(id: string, data: Record<string, unknown>): GoalRecord {
  if (typeof data.kidId !== 'string' || data.kidId.trim() === '') {
    throw new StoreError('invalid_document', `Invalid goals/${id}: "kidId" is required.`);
  }
  const record: GoalRecord = {
    id,
    kidId: data.kidId,
    name: typeof data.name === 'string' ? data.name : '',
    targetCents:
      typeof data.targetCents === 'number' && Number.isSafeInteger(data.targetCents)
        ? data.targetCents
        : 0,
    balanceCents:
      typeof data.balanceCents === 'number' && Number.isSafeInteger(data.balanceCents)
        ? data.balanceCents
        : 0
  };
  if (typeof data.archivedAt === 'string' && data.archivedAt !== '') {
    record.archivedAt = data.archivedAt;
  }
  return record;
}

export function serializeGoalRecord(record: GoalRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    kidId: record.kidId,
    name: record.name,
    targetCents: record.targetCents,
    balanceCents: record.balanceCents
  };
  if (record.archivedAt !== undefined) {
    doc.archivedAt = record.archivedAt;
  }
  return doc;
}

const VALID_CASHOUT_STATUSES = new Set<CashoutStatus>([
  'pending',
  'approved',
  'denied',
  'cancelled'
]);

export function parseCashoutRecord(id: string, data: Record<string, unknown>): CashoutRecord {
  if (typeof data.kidId !== 'string' || data.kidId.trim() === '') {
    throw new StoreError('invalid_document', `Invalid cashouts/${id}: "kidId" is required.`);
  }
  if (
    typeof data.amountCents !== 'number' ||
    !Number.isSafeInteger(data.amountCents) ||
    data.amountCents <= 0
  ) {
    throw new StoreError(
      'invalid_document',
      `Invalid cashouts/${id}: "amountCents" must be a positive safe integer.`
    );
  }
  const vaultShareCents =
    data.vaultShareCents === undefined
      ? 0
      : typeof data.vaultShareCents === 'number' &&
          Number.isSafeInteger(data.vaultShareCents) &&
          data.vaultShareCents >= 0
        ? data.vaultShareCents
        : null;
  if (vaultShareCents === null) {
    throw new StoreError(
      'invalid_document',
      `Invalid cashouts/${id}: "vaultShareCents" must be a non-negative safe integer.`
    );
  }
  const rawStatus = data.status;
  if (typeof rawStatus !== 'string' || !VALID_CASHOUT_STATUSES.has(rawStatus as CashoutStatus)) {
    throw new StoreError(
      'invalid_document',
      `Invalid cashouts/${id}: "status" must be pending, approved, denied, or cancelled.`
    );
  }

  const record: CashoutRecord = {
    id,
    kidId: data.kidId,
    amountCents: data.amountCents,
    vaultShareCents,
    status: rawStatus as CashoutStatus,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : ''
  };
  if (typeof data.decidedAt === 'string' && data.decidedAt !== '') {
    record.decidedAt = data.decidedAt;
  }
  if (typeof data.decidedBy === 'string' && data.decidedBy !== '') {
    record.decidedBy = data.decidedBy;
  }
  return record;
}

export function serializeCashoutRecord(record: CashoutRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    kidId: record.kidId,
    amountCents: record.amountCents,
    vaultShareCents: record.vaultShareCents,
    status: record.status,
    createdAt: record.createdAt
  };
  if (record.decidedAt !== undefined) {
    doc.decidedAt = record.decidedAt;
  }
  if (record.decidedBy !== undefined) {
    doc.decidedBy = record.decidedBy;
  }
  return doc;
}

export function parseCelebrationRecord(
  id: string,
  data: Record<string, unknown>
): CelebrationRecord {
  if (typeof data.kidId !== 'string' || data.kidId.trim() === '') {
    throw new StoreError('invalid_document', `Invalid celebrations/${id}: "kidId" is required.`);
  }
  const rawKind = data.kind;
  if (rawKind !== 'approval' && rawKind !== 'badge' && rawKind !== 'belt') {
    throw new StoreError(
      'invalid_document',
      `Invalid celebrations/${id}: "kind" must be approval, badge, or belt.`
    );
  }
  const createdAt = typeof data.createdAt === 'string' ? data.createdAt : '';
  const seenAt = typeof data.seenAt === 'string' && data.seenAt !== '' ? data.seenAt : undefined;
  const rawPayload =
    data.payload && typeof data.payload === 'object' && !Array.isArray(data.payload)
      ? (data.payload as Record<string, unknown>)
      : {};

  const kind = rawKind as CelebrationKind;
  switch (kind) {
    case 'approval': {
      const source = rawPayload.source === 'request' ? 'request' : 'completion';
      const payload: ApprovalCelebrationPayload = {
        source,
        refId: typeof rawPayload.refId === 'string' ? rawPayload.refId : '',
        title: typeof rawPayload.title === 'string' ? rawPayload.title : '',
        amountCents:
          typeof rawPayload.amountCents === 'number' && Number.isSafeInteger(rawPayload.amountCents)
            ? rawPayload.amountCents
            : 0,
        oldBalanceCents:
          typeof rawPayload.oldBalanceCents === 'number' &&
          Number.isSafeInteger(rawPayload.oldBalanceCents)
            ? rawPayload.oldBalanceCents
            : 0,
        newBalanceCents:
          typeof rawPayload.newBalanceCents === 'number' &&
          Number.isSafeInteger(rawPayload.newBalanceCents)
            ? rawPayload.newBalanceCents
            : 0
      };
      const record: CelebrationRecord = {
        id,
        kidId: data.kidId,
        kind: 'approval',
        payload,
        createdAt
      };
      if (seenAt !== undefined) {
        record.seenAt = seenAt;
      }
      return record;
    }
    case 'badge': {
      const record: CelebrationRecord = {
        id,
        kidId: data.kidId,
        kind: 'badge',
        payload: { ...rawPayload },
        createdAt
      };
      if (seenAt !== undefined) {
        record.seenAt = seenAt;
      }
      return record;
    }
    case 'belt': {
      const record: CelebrationRecord = {
        id,
        kidId: data.kidId,
        kind: 'belt',
        payload: { ...rawPayload },
        createdAt
      };
      if (seenAt !== undefined) {
        record.seenAt = seenAt;
      }
      return record;
    }
    default:
      return assertNever(kind);
  }
}

export function serializeCelebrationRecord(record: CelebrationRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    kidId: record.kidId,
    kind: record.kind,
    payload: { ...record.payload },
    createdAt: record.createdAt
  };
  if (record.seenAt !== undefined) {
    doc.seenAt = record.seenAt;
  }
  return doc;
}

export function celebrationKindRank(kind: CelebrationRecord['kind']): number {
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

export function compareCelebrations(a: CelebrationRecord, b: CelebrationRecord): number {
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

export function parseHabitRecord(id: string, data: Record<string, unknown>): HabitRecord {
  const record: HabitRecord = {
    id,
    name: typeof data.name === 'string' ? data.name : '',
    icon: typeof data.icon === 'string' ? data.icon : '',
    starter: data.starter === true
  };
  if (typeof data.archivedAt === 'string' && data.archivedAt !== '') {
    record.archivedAt = data.archivedAt;
  }
  return record;
}

export function serializeHabitRecord(record: HabitRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    name: record.name,
    icon: record.icon,
    starter: record.starter
  };
  if (record.archivedAt !== undefined) {
    doc.archivedAt = record.archivedAt;
  }
  return doc;
}

export function parseHabitCheckRecord(id: string, data: Record<string, unknown>): HabitCheckRecord {
  if (typeof data.kidId !== 'string' || data.kidId.trim() === '') {
    throw new StoreError('invalid_document', `Invalid habitChecks/${id}: "kidId" is required.`);
  }
  if (typeof data.habitId !== 'string' || data.habitId.trim() === '') {
    throw new StoreError('invalid_document', `Invalid habitChecks/${id}: "habitId" is required.`);
  }
  if (typeof data.date !== 'string') {
    throw new StoreError('invalid_document', `Invalid habitChecks/${id}: "date" is required.`);
  }
  let date;
  try {
    date = parseLocalDay(data.date);
  } catch {
    throw new StoreError(
      'invalid_document',
      `Invalid habitChecks/${id}: "date" must be a valid YYYY-MM-DD local day.`
    );
  }
  return {
    id,
    kidId: data.kidId,
    habitId: data.habitId,
    date,
    checkedAt: typeof data.checkedAt === 'string' ? data.checkedAt : '',
    checkedBy: typeof data.checkedBy === 'string' ? data.checkedBy : ''
  };
}

export function serializeHabitCheckRecord(record: HabitCheckRecord): Record<string, unknown> {
  return {
    kidId: record.kidId,
    habitId: record.habitId,
    date: record.date,
    checkedAt: record.checkedAt,
    checkedBy: record.checkedBy
  };
}

export function parseSessionRecord(
  tokenHash: string,
  data: Record<string, unknown>
): SessionRecord {
  const kind = data.kind;
  if (kind !== 'parent' && kind !== 'board' && kind !== 'kid') {
    throw new StoreError(
      'invalid_document',
      'Invalid session document: "kind" must be parent, board, or kid.'
    );
  }
  if (typeof data.id !== 'string' || data.id.trim() === '') {
    throw new StoreError('invalid_document', 'Invalid session document: "id" is required.');
  }

  const record: SessionRecord = {
    id: data.id,
    tokenHash,
    kind: kind as SessionKind,
    memberId: typeof data.memberId === 'string' ? data.memberId : null,
    lockedKidId: typeof data.lockedKidId === 'string' ? data.lockedKidId : null,
    activeMemberId: typeof data.activeMemberId === 'string' ? data.activeMemberId : null,
    parentUnlockedAt: typeof data.parentUnlockedAt === 'string' ? data.parentUnlockedAt : null,
    expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : '',
    lastSeenAt: typeof data.lastSeenAt === 'string' ? data.lastSeenAt : '',
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : ''
  };

  if (typeof data.email === 'string' && data.email.trim() !== '') {
    record.email = normalizeEmail(data.email);
  }
  if (typeof data.displayName === 'string' && data.displayName.trim() !== '') {
    record.displayName = data.displayName.trim();
  }
  if (typeof data.label === 'string' && data.label.trim() !== '') {
    record.label = data.label;
  }

  return record;
}

export function serializeSessionRecord(record: SessionRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    id: record.id,
    kind: record.kind,
    memberId: record.memberId,
    lockedKidId: record.lockedKidId,
    activeMemberId: record.activeMemberId,
    parentUnlockedAt: record.parentUnlockedAt,
    expiresAt: record.expiresAt,
    lastSeenAt: record.lastSeenAt,
    createdAt: record.createdAt
  };
  if (record.email !== undefined) {
    doc.email = normalizeEmail(record.email);
  }
  if (record.displayName !== undefined) {
    doc.displayName = record.displayName;
  }
  if (record.label !== undefined) {
    doc.label = record.label;
  }
  return doc;
}

export function parseDeviceLinkRecord(
  codeHash: string,
  data: Record<string, unknown>
): DeviceLinkRecord {
  return {
    codeHash,
    lockedKidId: typeof data.lockedKidId === 'string' ? data.lockedKidId : null,
    expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : '',
    usedAt: typeof data.usedAt === 'string' ? data.usedAt : null,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : ''
  };
}

export function serializeDeviceLinkRecord(record: DeviceLinkRecord): Record<string, unknown> {
  return {
    lockedKidId: record.lockedKidId,
    expiresAt: record.expiresAt,
    usedAt: record.usedAt,
    createdAt: record.createdAt,
    createdBy: record.createdBy
  };
}

function parseDayRecordItem(dayId: string, raw: unknown): DayRecordItem {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StoreError('invalid_document', `Invalid days/${dayId}: item must be an object.`);
  }
  const entry = raw as Record<string, unknown>;
  const source = entry.source;
  if (source !== 'chore' && source !== 'habit') {
    throw new StoreError(
      'invalid_document',
      `Invalid days/${dayId}: item "source" must be chore or habit.`
    );
  }
  const outcome = entry.outcome;
  if (outcome !== 'done' && outcome !== 'missed' && outcome !== 'taken_by_sibling') {
    throw new StoreError('invalid_document', `Invalid days/${dayId}: invalid item "outcome".`);
  }
  if (typeof entry.id !== 'string' || entry.id.trim() === '') {
    throw new StoreError('invalid_document', `Invalid days/${dayId}: item "id" is required.`);
  }
  if (typeof entry.name !== 'string') {
    throw new StoreError('invalid_document', `Invalid days/${dayId}: item "name" must be string.`);
  }

  const item: DayRecordItem = {
    source: source as DayRecordItemSource,
    id: entry.id,
    name: entry.name,
    outcome: outcome as DayRecordItemOutcome
  };
  if (typeof entry.rewardCents === 'number' && Number.isSafeInteger(entry.rewardCents)) {
    item.rewardCents = entry.rewardCents;
  }
  if (typeof entry.penaltyCents === 'number' && Number.isSafeInteger(entry.penaltyCents)) {
    item.penaltyCents = entry.penaltyCents;
  }
  return item;
}

export function parseDayRecord(id: string, data: Record<string, unknown>): DayRecord {
  let kidId = typeof data.kidId === 'string' && data.kidId.trim() !== '' ? data.kidId : '';
  let rawDate = typeof data.date === 'string' && data.date.trim() !== '' ? data.date : '';

  if (kidId === '' || rawDate === '') {
    const match = /^(.+)_(\d{4}-\d{2}-\d{2})$/.exec(id);
    if (match) {
      if (kidId === '') kidId = match[1];
      if (rawDate === '') rawDate = match[2];
    }
  }
  if (kidId === '' || rawDate === '') {
    throw new StoreError(
      'invalid_document',
      `Invalid days/${id}: "kidId" and "date" are required.`
    );
  }
  const date = parseLocalDay(rawDate);

  const items = Array.isArray(data.items)
    ? data.items.map((item) => parseDayRecordItem(id, item))
    : [];
  const due =
    typeof data.due === 'number' && Number.isInteger(data.due) && data.due >= 0 ? data.due : 0;
  const done =
    typeof data.done === 'number' && Number.isInteger(data.done) && data.done >= 0 ? data.done : 0;
  const perfect = data.perfect === true;
  const missedCents =
    typeof data.missedCents === 'number' &&
    Number.isSafeInteger(data.missedCents) &&
    data.missedCents >= 0
      ? data.missedCents
      : 0;

  return {
    id,
    kidId,
    date,
    items,
    due,
    done,
    perfect,
    missedCents
  };
}

export function serializeDayRecord(record: DayRecord): Record<string, unknown> {
  return {
    kidId: record.kidId,
    date: record.date,
    items: record.items.map((item) => {
      const serialized: Record<string, unknown> = {
        source: item.source,
        id: item.id,
        name: item.name,
        outcome: item.outcome
      };
      if (item.rewardCents !== undefined) {
        serialized.rewardCents = item.rewardCents;
      }
      if (item.penaltyCents !== undefined) {
        serialized.penaltyCents = item.penaltyCents;
      }
      return serialized;
    }),
    due: record.due,
    done: record.done,
    perfect: record.perfect,
    missedCents: record.missedCents
  };
}

export function parseJobRunRecord(id: string, data: Record<string, unknown>): JobRunRecord {
  let rawStep: unknown = data.step;
  let rawDate: unknown = data.date;

  if (!isValidRolloverJobStep(rawStep) || typeof rawDate !== 'string' || rawDate.trim() === '') {
    const match = /^([a-z]+)_(\d{4}-\d{2}-\d{2})$/.exec(id);
    if (match) {
      if (!isValidRolloverJobStep(rawStep)) rawStep = match[1];
      if (typeof rawDate !== 'string' || rawDate.trim() === '') rawDate = match[2];
    }
  }
  if (!isValidRolloverJobStep(rawStep)) {
    throw new StoreError('invalid_document', `Invalid jobRuns/${id}: invalid "step".`);
  }
  if (typeof rawDate !== 'string' || rawDate.trim() === '') {
    throw new StoreError('invalid_document', `Invalid jobRuns/${id}: "date" is required.`);
  }

  return {
    id,
    step: rawStep as RolloverJobStep,
    date: parseLocalDay(rawDate),
    ranAt: typeof data.ranAt === 'string' ? data.ranAt : ''
  };
}

export function serializeJobRunRecord(record: JobRunRecord): Record<string, unknown> {
  return {
    step: record.step,
    date: record.date,
    ranAt: record.ranAt
  };
}
