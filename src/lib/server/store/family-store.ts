import { createHash } from 'node:crypto';
import {
  FieldPath,
  FieldValue,
  type DocumentData,
  type DocumentReference,
  type Firestore,
  type Transaction,
  type QuerySnapshot
} from 'firebase-admin/firestore';
import {
  ACCENT_COLOR_IDS,
  assertCents,
  assertValidAccentColor,
  assertValidBeltLadder,
  assertValidTimeZone,
  cloneDefaultBeltLadder,
  computeKidTotalBalanceCents,
  DEFAULT_ACCENT_COLOR,
  getPinLockoutStatus,
  isChoreDueOnDay,
  isSessionExpired,
  isValidBeltId,
  makeCompletionId,
  makeCompletionLedgerId,
  makeRequestLedgerId,
  normalizeEmail,
  parseLocalDay,
  recordFailedPinAttempt,
  REQUEST_AMOUNT_MAX_CENTS,
  REQUEST_AMOUNT_MIN_CENTS,
  resetPinLockout,
  resolveChoreAssignmentForDay,
  type AccentColorId,
  type BeltId,
  type BeltStep,
  type ChoreMode,
  type ChoreRepeat,
  type CompletionStatus,
  type LedgerEntryKind,
  type LedgerPlace,
  type LocalDay,
  type PendingChoreAssignment,
  type PinLockoutState,
  type RequestKind,
  type RequestStatus,
  type SessionKind,
  type Weekday
} from '$lib/server/domain';
import { getRuntimeFirestore } from './firestore';
import {
  COLLECTIONS,
  FAMILY_DOC_PATH,
  StoreError,
  type ApprovalCelebrationPayload,
  type ApproveCompletionInput,
  type ApproveCompletionResult,
  type ApproveDidRequestInput,
  type ApproveDidRequestResult,
  type CancelRequestInput,
  type CelebrationKind,
  type CelebrationRecord,
  type ChoreRecord,
  type CompletePinSwitchInput,
  type CompletePinSwitchResult,
  type CompletionRecord,
  type ConsumeRateLimitInput,
  type ConvertWantRequestToChoreInput,
  type ConvertWantRequestToChoreResult,
  type CreateChoreInput,
  type CreateDeviceLinkInput,
  type CreateFamilySetupInput,
  type CreateFamilySetupResult,
  type CreateHabitInput,
  type CreateMemberInput,
  type CreateRequestInput,
  type CreateSessionInput,
  type DeviceLinkRecord,
  type ExportedDocument,
  type FamilyDataExport,
  type FamilyRecord,
  type FamilyStore,
  type GetOrCreateParentInput,
  type GoalRecord,
  type HabitRecord,
  type LedgerEntryRecord,
  type ListGoalsOptions,
  type ListLedgerEntriesOptions,
  type MemberAllowance,
  type MemberRecord,
  type RateLimitConsumeResult,
  type RedeemDeviceLinkInput,
  type RedeemDeviceLinkResult,
  type RejectRequestInput,
  type RequestRecord,
  type SendBackCompletionInput,
  type SessionRecord,
  type SubmitCompletionInput,
  type UndoCompletionInput,
  type UpdateChorePatch,
  type UpdateFamilySettingsPatch,
  type UpdateMemberPatch,
  type UpdateSessionPatch
} from './types';

export { COLLECTIONS, FAMILY_DOC_PATH, StoreError } from './types';
export type {
  ApprovalCelebrationPayload,
  ApproveCompletionInput,
  ApproveCompletionResult,
  ApproveDidRequestInput,
  ApproveDidRequestResult,
  CancelRequestInput,
  CelebrationKind,
  CelebrationRecord,
  ChoreRecord,
  CompletePinSwitchInput,
  CompletePinSwitchResult,
  CompletionRecord,
  ConsumeRateLimitInput,
  ConvertWantRequestToChoreInput,
  ConvertWantRequestToChoreResult,
  CreateChoreInput,
  CreateDeviceLinkInput,
  CreateFamilySetupInput,
  CreateFamilySetupResult,
  CreateHabitInput,
  CreateMemberInput,
  CreateRequestInput,
  CreateSessionInput,
  DeviceLinkRecord,
  ExportedDocument,
  FamilyDataExport,
  FamilyRecord,
  FamilyStore,
  GetOrCreateParentInput,
  GoalRecord,
  HabitRecord,
  LedgerEntryRecord,
  ListGoalsOptions,
  ListLedgerEntriesOptions,
  MemberAllowance,
  MemberRecord,
  MemberStreak,
  RateLimitConsumeResult,
  RedeemDeviceLinkInput,
  RedeemDeviceLinkResult,
  RejectRequestInput,
  RequestRecord,
  SendBackCompletionInput,
  SessionRecord,
  SetupKidInput,
  SetupParentInput,
  StoreErrorCode,
  SubmitCompletionInput,
  UndoCompletionInput,
  UpdateChorePatch,
  UpdateFamilySettingsPatch,
  UpdateMemberPatch,
  UpdateSessionPatch
} from './types';

const DEFAULT_VAULT_PCT = 20;
const MAX_BATCH_OPERATIONS = 450;

function assertNever(value: never): never {
  throw new Error(`Unexpected store variant: ${String(value)}`);
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function isAlreadyExistsError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = 'code' in error ? (error as { code: unknown }).code : undefined;
  if (code === 6 || code === 'already-exists' || code === 'ALREADY_EXISTS') {
    return true;
  }
  const message = 'message' in error ? String((error as { message: unknown }).message) : '';
  return message.includes('ALREADY_EXISTS') || message.includes('Document already exists');
}

function pickUnusedAccentColorFromMembers(members: readonly MemberRecord[]): AccentColorId {
  const used = new Set(members.map((member) => member.color));
  for (const color of ACCENT_COLOR_IDS) {
    if (!used.has(color)) {
      return color;
    }
  }
  return DEFAULT_ACCENT_COLOR;
}

function parseBeltLadder(raw: unknown): BeltStep[] {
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

function parseFamilyRecord(data: Record<string, unknown>): FamilyRecord {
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

function serializeFamilyRecord(record: FamilyRecord): Record<string, unknown> {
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

function parseMemberRecord(id: string, data: Record<string, unknown>): MemberRecord {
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

  const rawAllowance = (data.allowance ?? {}) as Record<string, unknown>;
  const allowance: MemberAllowance = {
    cents:
      typeof rawAllowance.cents === 'number' && Number.isSafeInteger(rawAllowance.cents)
        ? rawAllowance.cents
        : 0
  };
  if (
    typeof rawAllowance.payday === 'number' &&
    Number.isInteger(rawAllowance.payday) &&
    rawAllowance.payday >= 0 &&
    rawAllowance.payday <= 6
  ) {
    allowance.payday = rawAllowance.payday as Weekday;
  }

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

function buildNewMemberRecord(id: string, input: CreateMemberInput): MemberRecord {
  const allowance: MemberAllowance = {
    cents: input.allowance?.cents ?? 0
  };
  if (input.allowance?.payday !== undefined) {
    allowance.payday = input.allowance.payday;
  }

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

function serializeMemberRecord(record: MemberRecord): Record<string, unknown> {
  const allowance: Record<string, unknown> = { cents: record.allowance.cents };
  if (record.allowance.payday !== undefined) {
    allowance.payday = record.allowance.payday;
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

function parseChoreRecord(id: string, data: Record<string, unknown>): ChoreRecord {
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

function serializeChoreRecord(record: ChoreRecord): Record<string, unknown> {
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

function parseCompletionRecord(id: string, data: Record<string, unknown>): CompletionRecord {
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
  if (typeof data.decidedAt === 'string' && data.decidedAt !== '') {
    record.decidedAt = data.decidedAt;
  }
  if (typeof data.decidedBy === 'string' && data.decidedBy !== '') {
    record.decidedBy = data.decidedBy;
  }
  if (typeof data.reason === 'string' && data.reason !== '') {
    record.reason = data.reason;
  }
  return record;
}

function serializeCompletionRecord(record: CompletionRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    choreId: record.choreId,
    kidId: record.kidId,
    date: record.date,
    mode: record.mode,
    status: record.status,
    rewardCents: record.rewardCents,
    submittedAt: record.submittedAt
  };
  if (record.decidedAt !== undefined) {
    doc.decidedAt = record.decidedAt;
  }
  if (record.decidedBy !== undefined) {
    doc.decidedBy = record.decidedBy;
  }
  if (record.reason !== undefined) {
    doc.reason = record.reason;
  }
  return doc;
}

function parseRequestRecord(id: string, data: Record<string, unknown>): RequestRecord {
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

function serializeRequestRecord(record: RequestRecord): Record<string, unknown> {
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

const VALID_LEDGER_KINDS = new Set<LedgerEntryKind>([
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

function parseLedgerEntryRecord(id: string, data: Record<string, unknown>): LedgerEntryRecord {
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

function serializeLedgerEntryRecord(record: LedgerEntryRecord): Record<string, unknown> {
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

function parseGoalRecord(id: string, data: Record<string, unknown>): GoalRecord {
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

function parseCelebrationRecord(id: string, data: Record<string, unknown>): CelebrationRecord {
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

function serializeCelebrationRecord(record: CelebrationRecord): Record<string, unknown> {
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

function parseHabitRecord(id: string, data: Record<string, unknown>): HabitRecord {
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

function serializeHabitRecord(record: HabitRecord): Record<string, unknown> {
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

function parseSessionRecord(tokenHash: string, data: Record<string, unknown>): SessionRecord {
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

function serializeSessionRecord(record: SessionRecord): Record<string, unknown> {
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

function parseDeviceLinkRecord(codeHash: string, data: Record<string, unknown>): DeviceLinkRecord {
  return {
    codeHash,
    lockedKidId: typeof data.lockedKidId === 'string' ? data.lockedKidId : null,
    expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : '',
    usedAt: typeof data.usedAt === 'string' ? data.usedAt : null,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : ''
  };
}

function serializeDeviceLinkRecord(record: DeviceLinkRecord): Record<string, unknown> {
  return {
    lockedKidId: record.lockedKidId,
    expiresAt: record.expiresAt,
    usedAt: record.usedAt,
    createdAt: record.createdAt,
    createdBy: record.createdBy
  };
}

type BatchMutation =
  | { kind: 'delete'; ref: DocumentReference }
  | { kind: 'update'; ref: DocumentReference; data: Record<string, unknown> };

function prefixUpperBound(prefix: string): string {
  const lastCharCode = prefix.charCodeAt(prefix.length - 1);
  return prefix.slice(0, -1) + String.fromCharCode(lastCharCode + 1);
}

export function createFamilyStore(db?: Firestore): FamilyStore {
  let cachedDb = db;

  function resolveDb(): Firestore {
    if (!cachedDb) {
      cachedDb = getRuntimeFirestore();
    }
    return cachedDb;
  }

  function familyRef(firestore: Firestore) {
    return firestore.doc(FAMILY_DOC_PATH);
  }

  async function incrementFamilyRevision(tx: Transaction, firestore: Firestore): Promise<void> {
    const ref = familyRef(firestore);
    const snap = await tx.get(ref);
    if (snap.exists) {
      tx.update(ref, { rev: FieldValue.increment(1) });
    }
  }

  function rateLimitRef(firestore: Firestore, scope: string, key: string) {
    const docId = `${scope}_${sha256Hex(key)}`;
    return firestore.collection(COLLECTIONS.rateLimits).doc(docId);
  }

  return {
    async getFamily(): Promise<FamilyRecord | null> {
      const snapshot = await familyRef(resolveDb()).get();
      if (!snapshot.exists) {
        return null;
      }

      const data = snapshot.data();
      if (!data) {
        return null;
      }

      return parseFamilyRecord(data);
    },

    async getRevision(): Promise<number | null> {
      const snapshot = await familyRef(resolveDb()).get();
      if (!snapshot.exists) {
        return null;
      }
      const data = snapshot.data();
      if (!data) {
        return null;
      }
      return parseFamilyRecord(data).rev;
    },

    async createFamilySetup(input: CreateFamilySetupInput): Promise<CreateFamilySetupResult> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      assertValidTimeZone(input.family.timezone);
      const beltLadder = input.family.beltLadder
        ? input.family.beltLadder.map((step) => ({ ...step }))
        : cloneDefaultBeltLadder();
      assertValidBeltLadder(beltLadder);

      return firestore.runTransaction(async (tx) => {
        const existingFamily = await tx.get(famRef);
        if (existingFamily.exists) {
          throw new StoreError('family_already_exists', 'Family has already been set up.');
        }

        const parentSessionRef = input.parentSessionTokenHash
          ? firestore.collection(COLLECTIONS.sessions).doc(input.parentSessionTokenHash)
          : null;
        const parentSessionSnap = parentSessionRef ? await tx.get(parentSessionRef) : null;

        const family: FamilyRecord = {
          name: input.family.name,
          timezone: input.family.timezone,
          rev: 1,
          beltLadder,
          createdAt: input.family.createdAt
        };

        const parentRef = input.parent.id
          ? firestore.collection(COLLECTIONS.members).doc(input.parent.id)
          : firestore.collection(COLLECTIONS.members).doc();
        const parent = buildNewMemberRecord(parentRef.id, {
          role: 'parent',
          name: input.parent.name,
          email: input.parent.email,
          color: input.parent.color,
          avatar: input.parent.avatar,
          pinHash: input.parent.pinHash,
          createdAt: input.family.createdAt
        });

        const kidEntries = input.kids.map((kidInput) => {
          const kidRef = kidInput.id
            ? firestore.collection(COLLECTIONS.members).doc(kidInput.id)
            : firestore.collection(COLLECTIONS.members).doc();
          const kid = buildNewMemberRecord(kidRef.id, {
            role: 'kid',
            name: kidInput.name,
            age: kidInput.age,
            color: kidInput.color,
            avatar: kidInput.avatar,
            pinHash: kidInput.pinHash,
            createdAt: input.family.createdAt
          });
          return { ref: kidRef, record: kid };
        });

        const kidIds = kidEntries.map((entry) => entry.record.id);

        const choreEntries = (input.starterChores ?? []).map((preset) => {
          const choreRef = firestore.collection(COLLECTIONS.chores).doc();
          const chore: ChoreRecord = {
            id: choreRef.id,
            name: preset.name,
            icon: preset.icon,
            rewardCents: preset.rewardCents,
            enabled: true,
            mode: preset.mode,
            kidIds: [...kidIds],
            repeat: preset.repeat,
            days: [...preset.days]
          };
          return { ref: choreRef, record: chore };
        });

        const habitEntries = (input.starterHabits ?? []).map((preset) => {
          const habitRef = firestore.collection(COLLECTIONS.habits).doc();
          const habit: HabitRecord = {
            id: habitRef.id,
            name: preset.name,
            icon: preset.icon,
            starter: true
          };
          return { ref: habitRef, record: habit };
        });

        tx.set(famRef, serializeFamilyRecord(family));
        tx.set(parentRef, serializeMemberRecord(parent));
        for (const entry of kidEntries) {
          tx.set(entry.ref, serializeMemberRecord(entry.record));
        }
        for (const entry of choreEntries) {
          tx.set(entry.ref, serializeChoreRecord(entry.record));
        }
        for (const entry of habitEntries) {
          tx.set(entry.ref, serializeHabitRecord(entry.record));
        }
        if (parentSessionRef && parentSessionSnap?.exists) {
          tx.update(parentSessionRef, {
            memberId: parent.id,
            activeMemberId: parent.id
          });
        }

        return {
          family,
          parent,
          kids: kidEntries.map((entry) => entry.record),
          chores: choreEntries.map((entry) => entry.record),
          habits: habitEntries.map((entry) => entry.record)
        };
      });
    },

    async updateFamilySettings(patch: UpdateFamilySettingsPatch): Promise<FamilyRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);

      if (patch.timezone !== undefined) {
        assertValidTimeZone(patch.timezone);
      }
      if (patch.beltLadder !== undefined) {
        assertValidBeltLadder(patch.beltLadder);
      }

      return firestore.runTransaction(async (tx) => {
        const snap = await tx.get(famRef);
        if (!snap.exists || !snap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }

        const existing = parseFamilyRecord(snap.data()!);
        const updated: FamilyRecord = {
          ...existing,
          name: patch.name ?? existing.name,
          timezone: patch.timezone ?? existing.timezone,
          beltLadder: patch.beltLadder
            ? patch.beltLadder.map((step) => ({ ...step }))
            : existing.beltLadder,
          rev: existing.rev + 1
        };
        if (patch.lastRolledOverDate !== undefined) {
          updated.lastRolledOverDate = patch.lastRolledOverDate;
        }

        tx.set(famRef, serializeFamilyRecord(updated));
        return updated;
      });
    },

    async getMember(memberId: string): Promise<MemberRecord | null> {
      const snap = await resolveDb().collection(COLLECTIONS.members).doc(memberId).get();
      if (!snap.exists || !snap.data()) {
        return null;
      }
      return parseMemberRecord(snap.id, snap.data()!);
    },

    async getMemberByEmail(email: string): Promise<MemberRecord | null> {
      const normalized = normalizeEmail(email);
      if (normalized.length === 0) {
        return null;
      }
      const snap = await resolveDb()
        .collection(COLLECTIONS.members)
        .where('email', '==', normalized)
        .limit(1)
        .get();
      if (snap.empty) {
        return null;
      }
      const doc = snap.docs[0];
      return parseMemberRecord(doc.id, doc.data());
    },

    async listMembers(options: { includeArchived?: boolean } = {}): Promise<MemberRecord[]> {
      const includeArchived = options.includeArchived ?? true;
      const snap = await resolveDb().collection(COLLECTIONS.members).get();
      const members = snap.docs.map((doc) => parseMemberRecord(doc.id, doc.data()));
      return includeArchived
        ? members
        : members.filter((member) => member.archivedAt === undefined);
    },

    async createMember(input: CreateMemberInput): Promise<MemberRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const memberRef = input.id
        ? firestore.collection(COLLECTIONS.members).doc(input.id)
        : firestore.collection(COLLECTIONS.members).doc();

      return firestore.runTransaction(async (tx) => {
        const famSnap = await tx.get(famRef);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        const family = parseFamilyRecord(famSnap.data()!);
        const member = buildNewMemberRecord(memberRef.id, input);

        tx.set(memberRef, serializeMemberRecord(member));
        tx.update(famRef, { rev: family.rev + 1 });
        return member;
      });
    },

    async getOrCreateParentByEmail(input: GetOrCreateParentInput): Promise<MemberRecord> {
      const normalized = normalizeEmail(input.email);
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const membersCollection = firestore.collection(COLLECTIONS.members);
      const deterministicRef = membersCollection.doc(
        `parent_${sha256Hex(normalized).slice(0, 24)}`
      );

      return firestore.runTransaction(async (tx) => {
        const [famSnap, deterministicSnap, membersSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(deterministicRef),
          tx.get(membersCollection)
        ]);

        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }

        if (deterministicSnap.exists && deterministicSnap.data()) {
          const existing = parseMemberRecord(deterministicSnap.id, deterministicSnap.data()!);
          if (existing.role !== 'parent') {
            throw new StoreError(
              'member_email_conflict',
              'Email address is already associated with a non-parent profile.'
            );
          }
          return existing;
        }

        const existingMembers = membersSnap.docs.map((doc) =>
          parseMemberRecord(doc.id, doc.data())
        );
        const byEmail = existingMembers.find((member) => member.email === normalized);
        if (byEmail) {
          if (byEmail.role !== 'parent') {
            throw new StoreError(
              'member_email_conflict',
              'Email address is already associated with a non-parent profile.'
            );
          }
          return byEmail;
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const created = buildNewMemberRecord(deterministicRef.id, {
          role: 'parent',
          name: input.name,
          email: normalized,
          color: pickUnusedAccentColorFromMembers(existingMembers),
          avatar: input.avatar,
          pinHash: '',
          createdAt: input.createdAt
        });

        tx.set(deterministicRef, serializeMemberRecord(created));
        tx.update(famRef, { rev: family.rev + 1 });
        return created;
      });
    },

    async updateMember(memberId: string, patch: UpdateMemberPatch): Promise<MemberRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const memberRef = firestore.collection(COLLECTIONS.members).doc(memberId);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, memberSnap] = await Promise.all([tx.get(famRef), tx.get(memberRef)]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!memberSnap.exists || !memberSnap.data()) {
          throw new StoreError('member_not_found', `Member "${memberId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseMemberRecord(memberSnap.id, memberSnap.data()!);
        const updated: MemberRecord = { ...existing };

        if (patch.name !== undefined) updated.name = patch.name;
        if (patch.age === null) {
          delete updated.age;
        } else if (patch.age !== undefined) {
          updated.age = patch.age;
        }
        if (patch.color !== undefined) updated.color = patch.color;
        if (patch.avatar !== undefined) updated.avatar = patch.avatar;
        if (patch.email === null) {
          delete updated.email;
        } else if (patch.email !== undefined) {
          updated.email = normalizeEmail(patch.email);
        }
        if (patch.pinHash !== undefined) updated.pinHash = patch.pinHash;
        if (patch.pinFails !== undefined) updated.pinFails = patch.pinFails;
        if (patch.pinLockedUntil !== undefined) updated.pinLockedUntil = patch.pinLockedUntil;
        if (patch.pinLockedPermanent !== undefined) {
          updated.pinLockedPermanent = patch.pinLockedPermanent;
        }
        if (patch.celebrationsOn !== undefined) updated.celebrationsOn = patch.celebrationsOn;
        if (patch.archivedAt === null) {
          delete updated.archivedAt;
        } else if (patch.archivedAt !== undefined) {
          updated.archivedAt = patch.archivedAt;
        }
        if (patch.allowance !== undefined) updated.allowance = { ...patch.allowance };
        if (patch.vaultPct !== undefined) updated.vaultPct = patch.vaultPct;
        if (patch.minCashoutCents !== undefined) updated.minCashoutCents = patch.minCashoutCents;
        if (patch.allowNegative !== undefined) updated.allowNegative = patch.allowNegative;
        if (patch.habitIds !== undefined) updated.habitIds = [...patch.habitIds];

        tx.set(memberRef, serializeMemberRecord(updated));
        tx.update(famRef, { rev: family.rev + 1 });
        return updated;
      });
    },

    async updateMemberPinLockout(
      memberId: string,
      lockout: PinLockoutState
    ): Promise<MemberRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const memberRef = firestore.collection(COLLECTIONS.members).doc(memberId);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, memberSnap] = await Promise.all([tx.get(famRef), tx.get(memberRef)]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!memberSnap.exists || !memberSnap.data()) {
          throw new StoreError('member_not_found', `Member "${memberId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseMemberRecord(memberSnap.id, memberSnap.data()!);
        const updated: MemberRecord = {
          ...existing,
          pinFails: lockout.pinFails,
          pinLockedUntil: lockout.pinLockedUntil,
          pinLockedPermanent: lockout.pinLockedPermanent
        };

        tx.update(memberRef, {
          pinFails: updated.pinFails,
          pinLockedUntil: updated.pinLockedUntil,
          pinLockedPermanent: updated.pinLockedPermanent
        });
        tx.update(famRef, { rev: family.rev + 1 });
        return updated;
      });
    },

    async recordMemberPinFailure(memberId: string, nowIso: string): Promise<MemberRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const memberRef = firestore.collection(COLLECTIONS.members).doc(memberId);
      const now = new Date(nowIso);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, memberSnap] = await Promise.all([tx.get(famRef), tx.get(memberRef)]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!memberSnap.exists || !memberSnap.data()) {
          throw new StoreError('member_not_found', `Member "${memberId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseMemberRecord(memberSnap.id, memberSnap.data()!);
        const currentState: PinLockoutState = {
          pinFails: existing.pinFails,
          pinLockedUntil: existing.pinLockedUntil,
          pinLockedPermanent: existing.pinLockedPermanent
        };

        // If a concurrent request already triggered a lockout, preserve it without clearing or undercounting.
        if (getPinLockoutStatus(currentState, now).locked) {
          return existing;
        }

        const nextLockout = recordFailedPinAttempt(currentState, now);
        const updated: MemberRecord = {
          ...existing,
          pinFails: nextLockout.pinFails,
          pinLockedUntil: nextLockout.pinLockedUntil,
          pinLockedPermanent: nextLockout.pinLockedPermanent
        };

        tx.update(memberRef, {
          pinFails: updated.pinFails,
          pinLockedUntil: updated.pinLockedUntil,
          pinLockedPermanent: updated.pinLockedPermanent
        });
        tx.update(famRef, { rev: family.rev + 1 });
        return updated;
      });
    },

    async completeProfileSwitchWithPin(
      input: CompletePinSwitchInput
    ): Promise<CompletePinSwitchResult> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const memberRef = firestore.collection(COLLECTIONS.members).doc(input.memberId);
      const sessionRef = firestore.collection(COLLECTIONS.sessions).doc(input.sessionTokenHash);
      const now = new Date(input.nowIso);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, memberSnap, sessionSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(memberRef),
          tx.get(sessionRef)
        ]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!memberSnap.exists || !memberSnap.data()) {
          throw new StoreError('member_not_found', `Member "${input.memberId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseMemberRecord(memberSnap.id, memberSnap.data()!);

        if (existing.archivedAt !== undefined) {
          return { ok: false, reason: 'archived', member: existing };
        }

        const currentState: PinLockoutState = {
          pinFails: existing.pinFails,
          pinLockedUntil: existing.pinLockedUntil,
          pinLockedPermanent: existing.pinLockedPermanent
        };
        if (getPinLockoutStatus(currentState, now).locked) {
          return { ok: false, reason: 'locked', member: existing };
        }

        if (existing.pinHash !== input.expectedPinHash) {
          return { ok: false, reason: 'pin_changed', member: existing };
        }

        if (!sessionSnap.exists || !sessionSnap.data()) {
          return { ok: false, reason: 'session_missing', member: existing };
        }

        const existingSession = parseSessionRecord(input.sessionTokenHash, sessionSnap.data()!);
        if (isSessionExpired(existingSession.expiresAt, now)) {
          tx.update(famRef, { rev: family.rev + 1 });
          tx.delete(sessionRef);
          return { ok: false, reason: 'session_missing', member: existing };
        }
        const updatedSession: SessionRecord = { ...existingSession };
        if (input.sessionPatch.memberId !== undefined) {
          updatedSession.memberId = input.sessionPatch.memberId;
        }
        if (input.sessionPatch.lockedKidId !== undefined) {
          updatedSession.lockedKidId = input.sessionPatch.lockedKidId;
        }
        if (input.sessionPatch.activeMemberId !== undefined) {
          updatedSession.activeMemberId = input.sessionPatch.activeMemberId;
        }
        if (input.sessionPatch.parentUnlockedAt !== undefined) {
          updatedSession.parentUnlockedAt = input.sessionPatch.parentUnlockedAt;
        }
        if (input.sessionPatch.expiresAt !== undefined) {
          updatedSession.expiresAt = input.sessionPatch.expiresAt;
        }
        if (input.sessionPatch.lastSeenAt !== undefined) {
          updatedSession.lastSeenAt = input.sessionPatch.lastSeenAt;
        }
        if (input.sessionPatch.label === null) {
          delete updatedSession.label;
        } else if (input.sessionPatch.label !== undefined) {
          updatedSession.label = input.sessionPatch.label;
        }

        let updatedMember = existing;
        if (
          existing.pinFails > 0 ||
          existing.pinLockedUntil !== null ||
          existing.pinLockedPermanent
        ) {
          const cleared = resetPinLockout();
          updatedMember = {
            ...existing,
            pinFails: cleared.pinFails,
            pinLockedUntil: cleared.pinLockedUntil,
            pinLockedPermanent: cleared.pinLockedPermanent
          };
          tx.update(memberRef, {
            pinFails: updatedMember.pinFails,
            pinLockedUntil: updatedMember.pinLockedUntil,
            pinLockedPermanent: updatedMember.pinLockedPermanent
          });
        }

        tx.update(famRef, { rev: family.rev + 1 });
        tx.set(sessionRef, serializeSessionRecord(updatedSession));
        return { ok: true, member: updatedMember, session: updatedSession };
      });
    },

    async archiveKid(kidId: string, archivedAt: string): Promise<MemberRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const memberRef = firestore.collection(COLLECTIONS.members).doc(kidId);
      const lockedSessionsQuery = firestore
        .collection(COLLECTIONS.sessions)
        .where('lockedKidId', '==', kidId);
      const activeSessionsQuery = firestore
        .collection(COLLECTIONS.sessions)
        .where('activeMemberId', '==', kidId);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, memberSnap, lockedSessionsSnap, activeSessionsSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(memberRef),
          tx.get(lockedSessionsQuery),
          tx.get(activeSessionsQuery)
        ]);

        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!memberSnap.exists || !memberSnap.data()) {
          throw new StoreError('member_not_found', `Member "${kidId}" does not exist.`);
        }

        const existing = parseMemberRecord(memberSnap.id, memberSnap.data()!);
        if (existing.role !== 'kid') {
          throw new StoreError('member_not_kid', `Member "${kidId}" is not a Kid.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const updated: MemberRecord = { ...existing, archivedAt };

        const deletedSessionPaths = new Set<string>();
        for (const doc of lockedSessionsSnap.docs) {
          deletedSessionPaths.add(doc.ref.path);
          tx.delete(doc.ref);
        }

        for (const doc of activeSessionsSnap.docs) {
          if (deletedSessionPaths.has(doc.ref.path)) {
            continue;
          }
          const session = parseSessionRecord(doc.id, doc.data());
          const fallbackActive = session.kind === 'parent' ? session.memberId : null;
          tx.update(doc.ref, { activeMemberId: fallbackActive });
        }

        tx.update(memberRef, { archivedAt });
        tx.update(famRef, { rev: family.rev + 1 });
        return updated;
      });
    },

    async permanentlyDeleteArchivedKid(kidId: string): Promise<void> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const memberRef = firestore.collection(COLLECTIONS.members).doc(kidId);

      const [famSnap, memberSnap] = await Promise.all([famRef.get(), memberRef.get()]);
      if (!famSnap.exists || !famSnap.data()) {
        throw new StoreError('family_not_found', 'Family has not been set up.');
      }
      if (!memberSnap.exists || !memberSnap.data()) {
        throw new StoreError('member_not_found', `Member "${kidId}" does not exist.`);
      }

      const member = parseMemberRecord(memberSnap.id, memberSnap.data()!);
      if (member.role !== 'kid') {
        throw new StoreError('member_not_kid', `Member "${kidId}" is not a Kid.`);
      }
      if (!member.archivedAt) {
        throw new StoreError(
          'member_not_archived',
          `Kid "${kidId}" must be archived before permanent deletion.`
        );
      }

      const idPrefix = `${kidId}_`;
      const idUpper = prefixUpperBound(idPrefix);

      const [
        choresSnap,
        pendingChoresSnap,
        completionsSnap,
        requestsSnap,
        cashoutsSnap,
        goalsSnap,
        habitChecksByFieldSnap,
        habitChecksByIdSnap,
        ledgerSnap,
        daysByFieldSnap,
        daysByIdSnap,
        celebrationsSnap,
        lockedSessionsSnap,
        activeSessionsSnap,
        deviceLinksSnap
      ] = await Promise.all([
        firestore.collection(COLLECTIONS.chores).where('kidIds', 'array-contains', kidId).get(),
        firestore
          .collection(COLLECTIONS.chores)
          .where('pendingAssignment.kidIds', 'array-contains', kidId)
          .get(),
        firestore.collection(COLLECTIONS.completions).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.requests).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.cashouts).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.goals).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.habitChecks).where('kidId', '==', kidId).get(),
        firestore
          .collection(COLLECTIONS.habitChecks)
          .where(FieldPath.documentId(), '>=', idPrefix)
          .where(FieldPath.documentId(), '<', idUpper)
          .get(),
        firestore.collection(COLLECTIONS.ledger).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.days).where('kidId', '==', kidId).get(),
        firestore
          .collection(COLLECTIONS.days)
          .where(FieldPath.documentId(), '>=', idPrefix)
          .where(FieldPath.documentId(), '<', idUpper)
          .get(),
        firestore.collection(COLLECTIONS.celebrations).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.sessions).where('lockedKidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.sessions).where('activeMemberId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.deviceLinks).where('lockedKidId', '==', kidId).get()
      ]);

      const mutationsByPath = new Map<string, BatchMutation>();
      const queueDelete = (ref: DocumentReference) => {
        mutationsByPath.set(ref.path, { kind: 'delete', ref });
      };
      const queueUpdate = (ref: DocumentReference, data: Record<string, unknown>) => {
        const existing = mutationsByPath.get(ref.path);
        if (existing?.kind === 'delete') {
          return;
        }
        mutationsByPath.set(ref.path, { kind: 'update', ref, data });
      };

      const affectedChoresById = new Map<string, { ref: DocumentReference; chore: ChoreRecord }>();
      for (const doc of [...choresSnap.docs, ...pendingChoresSnap.docs]) {
        if (!affectedChoresById.has(doc.id)) {
          affectedChoresById.set(doc.id, {
            ref: doc.ref,
            chore: parseChoreRecord(doc.id, doc.data())
          });
        }
      }

      for (const { ref, chore } of affectedChoresById.values()) {
        const remainingKidIds = chore.kidIds.filter((id) => id !== kidId);
        let nextPending: PendingChoreAssignment | undefined;
        if (chore.pendingAssignment !== undefined) {
          const remainingPendingKidIds = chore.pendingAssignment.kidIds.filter(
            (id) => id !== kidId
          );
          if (remainingPendingKidIds.length > 0) {
            const nextPendingMode: ChoreMode =
              remainingPendingKidIds.length <= 1 && chore.pendingAssignment.mode === 'race'
                ? 'each'
                : chore.pendingAssignment.mode;
            nextPending = {
              effectiveFrom: chore.pendingAssignment.effectiveFrom,
              mode: nextPendingMode,
              kidIds: remainingPendingKidIds
            };
          }
        }

        if (remainingKidIds.length === 0 && nextPending === undefined) {
          queueDelete(ref);
        } else if (remainingKidIds.length === 0 && nextPending !== undefined) {
          queueUpdate(ref, {
            kidIds: nextPending.kidIds,
            mode: nextPending.mode,
            pendingAssignment: FieldValue.delete()
          });
        } else {
          const nextMode: ChoreMode =
            remainingKidIds.length <= 1 && chore.mode === 'race' ? 'each' : chore.mode;
          const updateData: Record<string, unknown> = {
            kidIds: remainingKidIds,
            mode: nextMode
          };
          if (chore.pendingAssignment !== undefined) {
            updateData.pendingAssignment =
              nextPending !== undefined
                ? {
                    effectiveFrom: nextPending.effectiveFrom,
                    mode: nextPending.mode,
                    kidIds: nextPending.kidIds
                  }
                : FieldValue.delete();
          }
          queueUpdate(ref, updateData);
        }
      }

      for (const snap of [
        completionsSnap,
        requestsSnap,
        cashoutsSnap,
        goalsSnap,
        habitChecksByFieldSnap,
        habitChecksByIdSnap,
        ledgerSnap,
        daysByFieldSnap,
        daysByIdSnap,
        celebrationsSnap,
        lockedSessionsSnap,
        deviceLinksSnap
      ]) {
        for (const doc of snap.docs) {
          queueDelete(doc.ref);
        }
      }

      for (const doc of activeSessionsSnap.docs) {
        if (mutationsByPath.get(doc.ref.path)?.kind === 'delete') {
          continue;
        }
        const session = parseSessionRecord(doc.id, doc.data());
        const fallbackActive = session.kind === 'parent' ? session.memberId : null;
        queueUpdate(doc.ref, { activeMemberId: fallbackActive });
      }

      // Delete dependent records and chore references first; delete members/{kidId} and bump rev
      // ONLY in the final batch so partial failures stay cleanly retryable without stranding data.
      const dependentMutations = Array.from(mutationsByPath.values());
      if (dependentMutations.length === 0) {
        const batch = firestore.batch();
        batch.delete(memberRef);
        batch.update(famRef, { rev: FieldValue.increment(1) });
        await batch.commit();
        return;
      }

      for (let offset = 0; offset < dependentMutations.length; offset += MAX_BATCH_OPERATIONS) {
        const chunk = dependentMutations.slice(offset, offset + MAX_BATCH_OPERATIONS);
        const isLastChunk = offset + MAX_BATCH_OPERATIONS >= dependentMutations.length;
        const batch = firestore.batch();

        for (const mutation of chunk) {
          switch (mutation.kind) {
            case 'delete':
              batch.delete(mutation.ref);
              break;
            case 'update':
              batch.update(mutation.ref, mutation.data);
              break;
            default:
              assertNever(mutation);
          }
        }

        if (isLastChunk) {
          batch.delete(memberRef);
          batch.update(famRef, { rev: FieldValue.increment(1) });
        }

        await batch.commit();
      }
    },

    async getChore(choreId: string): Promise<ChoreRecord | null> {
      const snap = await resolveDb().collection(COLLECTIONS.chores).doc(choreId).get();
      if (!snap.exists || !snap.data()) {
        return null;
      }
      return parseChoreRecord(snap.id, snap.data()!);
    },

    async listChores(options: { includeArchived?: boolean } = {}): Promise<ChoreRecord[]> {
      const includeArchived = options.includeArchived ?? true;
      const snap = await resolveDb().collection(COLLECTIONS.chores).get();
      const chores = snap.docs.map((doc) => parseChoreRecord(doc.id, doc.data()));
      return includeArchived ? chores : chores.filter((chore) => chore.archivedAt === undefined);
    },

    async listHabits(): Promise<HabitRecord[]> {
      const snap = await resolveDb().collection(COLLECTIONS.habits).get();
      return snap.docs.map((doc) => parseHabitRecord(doc.id, doc.data()));
    },

    async createChore(input: CreateChoreInput): Promise<ChoreRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const choreRef = input.id
        ? firestore.collection(COLLECTIONS.chores).doc(input.id)
        : firestore.collection(COLLECTIONS.chores).doc();

      return firestore.runTransaction(async (tx) => {
        const famSnap = await tx.get(famRef);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        const family = parseFamilyRecord(famSnap.data()!);
        const chore: ChoreRecord = {
          id: choreRef.id,
          name: input.name,
          icon: input.icon,
          rewardCents: input.rewardCents,
          enabled: input.enabled,
          mode: input.mode,
          kidIds: [...input.kidIds],
          repeat: input.repeat,
          days: [...input.days]
        };
        if (input.startsOn !== undefined) chore.startsOn = input.startsOn;
        if (input.endsOn !== undefined) chore.endsOn = input.endsOn;
        if (input.onceOn !== undefined) chore.onceOn = input.onceOn;
        if (input.penaltyCents !== undefined) chore.penaltyCents = input.penaltyCents;
        if (input.pendingAssignment !== undefined) {
          chore.pendingAssignment = {
            effectiveFrom: input.pendingAssignment.effectiveFrom,
            mode: input.pendingAssignment.mode,
            kidIds: [...input.pendingAssignment.kidIds]
          };
        }

        tx.set(choreRef, serializeChoreRecord(chore));
        tx.update(famRef, { rev: family.rev + 1 });
        return chore;
      });
    },

    async updateChore(choreId: string, patch: UpdateChorePatch): Promise<ChoreRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const choreRef = firestore.collection(COLLECTIONS.chores).doc(choreId);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, choreSnap] = await Promise.all([tx.get(famRef), tx.get(choreRef)]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!choreSnap.exists || !choreSnap.data()) {
          throw new StoreError('chore_not_found', `Chore "${choreId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseChoreRecord(choreSnap.id, choreSnap.data()!);
        const updated: ChoreRecord = { ...existing };

        if (patch.name !== undefined) updated.name = patch.name;
        if (patch.icon !== undefined) updated.icon = patch.icon;
        if (patch.rewardCents !== undefined) updated.rewardCents = patch.rewardCents;
        if (patch.enabled !== undefined) updated.enabled = patch.enabled;
        if (patch.mode !== undefined) updated.mode = patch.mode;
        if (patch.kidIds !== undefined) updated.kidIds = [...patch.kidIds];
        if (patch.repeat !== undefined) updated.repeat = patch.repeat;
        if (patch.days !== undefined) updated.days = [...patch.days];

        if (patch.startsOn === null) {
          delete updated.startsOn;
        } else if (patch.startsOn !== undefined) {
          updated.startsOn = patch.startsOn;
        }
        if (patch.endsOn === null) {
          delete updated.endsOn;
        } else if (patch.endsOn !== undefined) {
          updated.endsOn = patch.endsOn;
        }
        if (patch.onceOn === null) {
          delete updated.onceOn;
        } else if (patch.onceOn !== undefined) {
          updated.onceOn = patch.onceOn;
        }
        if (patch.penaltyCents === null) {
          delete updated.penaltyCents;
        } else if (patch.penaltyCents !== undefined) {
          updated.penaltyCents = patch.penaltyCents;
        }
        if (patch.pendingAssignment === null) {
          delete updated.pendingAssignment;
        } else if (patch.pendingAssignment !== undefined) {
          updated.pendingAssignment = {
            effectiveFrom: patch.pendingAssignment.effectiveFrom,
            mode: patch.pendingAssignment.mode,
            kidIds: [...patch.pendingAssignment.kidIds]
          };
        }
        if (patch.archivedAt === null) {
          delete updated.archivedAt;
        } else if (patch.archivedAt !== undefined) {
          updated.archivedAt = patch.archivedAt;
        }

        tx.set(choreRef, serializeChoreRecord(updated));
        tx.update(famRef, { rev: family.rev + 1 });
        return updated;
      });
    },

    async setChoreEnabled(choreId: string, enabled: boolean): Promise<ChoreRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const choreRef = firestore.collection(COLLECTIONS.chores).doc(choreId);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, choreSnap] = await Promise.all([tx.get(famRef), tx.get(choreRef)]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!choreSnap.exists || !choreSnap.data()) {
          throw new StoreError('chore_not_found', `Chore "${choreId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseChoreRecord(choreSnap.id, choreSnap.data()!);
        const updated: ChoreRecord = { ...existing, enabled };

        tx.update(choreRef, { enabled });
        tx.update(famRef, { rev: family.rev + 1 });
        return updated;
      });
    },

    async archiveChore(choreId: string, archivedAt: string): Promise<ChoreRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const choreRef = firestore.collection(COLLECTIONS.chores).doc(choreId);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, choreSnap] = await Promise.all([tx.get(famRef), tx.get(choreRef)]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!choreSnap.exists || !choreSnap.data()) {
          throw new StoreError('chore_not_found', `Chore "${choreId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseChoreRecord(choreSnap.id, choreSnap.data()!);
        const updated: ChoreRecord = { ...existing, archivedAt };

        tx.update(choreRef, { archivedAt });
        tx.update(famRef, { rev: family.rev + 1 });
        return updated;
      });
    },

    async createHabit(input: CreateHabitInput): Promise<HabitRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const habitRef = input.id
        ? firestore.collection(COLLECTIONS.habits).doc(input.id)
        : firestore.collection(COLLECTIONS.habits).doc();

      return firestore.runTransaction(async (tx) => {
        const famSnap = await tx.get(famRef);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        const family = parseFamilyRecord(famSnap.data()!);
        const habit: HabitRecord = {
          id: habitRef.id,
          name: input.name,
          icon: input.icon,
          starter: input.starter
        };

        tx.set(habitRef, serializeHabitRecord(habit));
        tx.update(famRef, { rev: family.rev + 1 });
        return habit;
      });
    },

    async getCompletion(completionId: string): Promise<CompletionRecord | null> {
      const snap = await resolveDb().collection(COLLECTIONS.completions).doc(completionId).get();
      if (!snap.exists || !snap.data()) {
        return null;
      }
      return parseCompletionRecord(snap.id, snap.data()!);
    },

    async listCompletionsForDate(date: LocalDay): Promise<CompletionRecord[]> {
      const validDate = parseLocalDay(date);
      const snap = await resolveDb()
        .collection(COLLECTIONS.completions)
        .where('date', '==', validDate)
        .get();
      return snap.docs
        .map((doc) => parseCompletionRecord(doc.id, doc.data()))
        .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.id.localeCompare(b.id));
    },

    async listPendingCompletions(options: { kidId?: string } = {}): Promise<CompletionRecord[]> {
      const snap = await resolveDb()
        .collection(COLLECTIONS.completions)
        .where('status', '==', 'pending')
        .get();
      let items = snap.docs.map((doc) => parseCompletionRecord(doc.id, doc.data()));
      if (options.kidId !== undefined) {
        items = items.filter((item) => item.kidId === options.kidId);
      }
      return items.sort(
        (a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.id.localeCompare(b.id)
      );
    },

    async listCompletionsForKidOnDate(kidId: string, date: LocalDay): Promise<CompletionRecord[]> {
      const allOnDate = await this.listCompletionsForDate(date);
      return allOnDate.filter((item) => item.kidId === kidId);
    },

    async submitCompletion(input: SubmitCompletionInput): Promise<CompletionRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const choreRef = firestore.collection(COLLECTIONS.chores).doc(input.choreId);
      const kidRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
      const validDate = parseLocalDay(input.date);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, choreSnap, kidSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(choreRef),
          tx.get(kidRef)
        ]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!choreSnap.exists || !choreSnap.data()) {
          throw new StoreError('chore_not_found', `Chore "${input.choreId}" does not exist.`);
        }
        if (!kidSnap.exists || !kidSnap.data()) {
          throw new StoreError('member_not_found', `Member "${input.kidId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const chore = parseChoreRecord(choreSnap.id, choreSnap.data()!);
        const kid = parseMemberRecord(kidSnap.id, kidSnap.data()!);

        if (kid.role !== 'kid') {
          throw new StoreError('member_not_kid', `Member "${input.kidId}" is not a Kid.`);
        }
        if (kid.archivedAt !== undefined) {
          throw new StoreError('member_archived', `Kid "${input.kidId}" is archived.`);
        }
        if (!isChoreDueOnDay(chore, validDate)) {
          throw new StoreError('chore_not_due', 'This chore is not due on the selected day.');
        }

        const effective = resolveChoreAssignmentForDay(chore, validDate);
        if (!effective.kidIds.includes(kid.id)) {
          throw new StoreError('chore_not_assigned', 'This chore is not assigned to this kid.');
        }

        const completionId = makeCompletionId({
          choreId: chore.id,
          mode: effective.mode,
          kidId: kid.id,
          date: validDate
        });
        const completionRef = firestore.collection(COLLECTIONS.completions).doc(completionId);
        const existingSnap = await tx.get(completionRef);

        if (existingSnap.exists && existingSnap.data()) {
          const existing = parseCompletionRecord(existingSnap.id, existingSnap.data()!);
          switch (existing.status) {
            case 'pending':
            case 'approved':
              if (effective.mode === 'race' && existing.kidId !== kid.id) {
                throw new StoreError(
                  'completion_already_claimed',
                  'Another kid has already claimed this chore.'
                );
              }
              throw new StoreError(
                'completion_already_exists',
                'Completion has already been submitted.'
              );
            case 'sent_back':
              break;
            default:
              assertNever(existing.status);
          }
        }

        const completion: CompletionRecord = {
          id: completionId,
          choreId: chore.id,
          kidId: kid.id,
          date: validDate,
          mode: effective.mode,
          status: 'pending',
          rewardCents: chore.rewardCents,
          submittedAt: input.submittedAt
        };

        tx.set(completionRef, serializeCompletionRecord(completion));
        tx.update(famRef, { rev: family.rev + 1 });
        return completion;
      });
    },

    async undoPendingCompletion(input: UndoCompletionInput): Promise<CompletionRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const completionRef = firestore.collection(COLLECTIONS.completions).doc(input.completionId);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, completionSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(completionRef)
        ]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!completionSnap.exists || !completionSnap.data()) {
          throw new StoreError(
            'completion_not_found',
            `Completion "${input.completionId}" does not exist.`
          );
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseCompletionRecord(completionSnap.id, completionSnap.data()!);

        if (existing.kidId !== input.kidId) {
          throw new StoreError(
            'completion_not_owner',
            'Only the kid who submitted this completion can undo it.'
          );
        }
        if (existing.status !== 'pending') {
          throw new StoreError('completion_not_pending', 'Only pending completions can be undone.');
        }

        tx.delete(completionRef);
        tx.update(famRef, { rev: family.rev + 1 });
        return existing;
      });
    },

    async sendBackCompletion(input: SendBackCompletionInput): Promise<CompletionRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const completionRef = firestore.collection(COLLECTIONS.completions).doc(input.completionId);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, completionSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(completionRef)
        ]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!completionSnap.exists || !completionSnap.data()) {
          throw new StoreError(
            'completion_not_found',
            `Completion "${input.completionId}" does not exist.`
          );
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseCompletionRecord(completionSnap.id, completionSnap.data()!);

        if (existing.status !== 'pending') {
          throw new StoreError(
            'completion_not_pending',
            'Only pending completions can be sent back.'
          );
        }
        if (
          (input.expectedSubmittedAt !== undefined &&
            existing.submittedAt !== input.expectedSubmittedAt) ||
          (input.expectedKidId !== undefined && existing.kidId !== input.expectedKidId)
        ) {
          throw new StoreError(
            'completion_stale',
            'This completion changed since you loaded the approvals queue.'
          );
        }

        const updated: CompletionRecord = {
          id: existing.id,
          choreId: existing.choreId,
          kidId: existing.kidId,
          date: existing.date,
          mode: existing.mode,
          status: 'sent_back',
          rewardCents: existing.rewardCents,
          submittedAt: existing.submittedAt,
          decidedAt: input.decidedAt,
          decidedBy: input.decidedBy
        };
        const trimmedReason = input.reason?.trim();
        if (trimmedReason && trimmedReason.length > 0) {
          updated.reason = trimmedReason;
        }

        tx.set(completionRef, serializeCompletionRecord(updated));
        tx.update(famRef, { rev: family.rev + 1 });
        return updated;
      });
    },

    async approveCompletion(input: ApproveCompletionInput): Promise<ApproveCompletionResult> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const completionRef = firestore.collection(COLLECTIONS.completions).doc(input.completionId);

      try {
        return await firestore.runTransaction(async (tx) => {
          const [famSnap, completionSnap] = await Promise.all([
            tx.get(famRef),
            tx.get(completionRef)
          ]);
          if (!famSnap.exists || !famSnap.data()) {
            throw new StoreError('family_not_found', 'Family has not been set up.');
          }
          if (!completionSnap.exists || !completionSnap.data()) {
            throw new StoreError(
              'completion_not_found',
              `Completion "${input.completionId}" does not exist.`
            );
          }

          const family = parseFamilyRecord(famSnap.data()!);
          const existing = parseCompletionRecord(completionSnap.id, completionSnap.data()!);
          if (existing.status !== 'pending') {
            throw new StoreError(
              'completion_not_pending',
              'Only pending completions can be approved.'
            );
          }
          if (
            (input.expectedSubmittedAt !== undefined &&
              existing.submittedAt !== input.expectedSubmittedAt) ||
            (input.expectedKidId !== undefined && existing.kidId !== input.expectedKidId)
          ) {
            throw new StoreError(
              'completion_stale',
              'This completion changed since you loaded the approvals queue.'
            );
          }

          const memberRef = firestore.collection(COLLECTIONS.members).doc(existing.kidId);
          const choreRef = firestore.collection(COLLECTIONS.chores).doc(existing.choreId);
          const goalsQuery = firestore
            .collection(COLLECTIONS.goals)
            .where('kidId', '==', existing.kidId);

          const [memberSnap, choreSnap, goalsSnap] = await Promise.all([
            tx.get(memberRef),
            tx.get(choreRef),
            tx.get(goalsQuery)
          ]);
          if (!memberSnap.exists || !memberSnap.data()) {
            throw new StoreError('member_not_found', `Member "${existing.kidId}" does not exist.`);
          }

          const member = parseMemberRecord(memberSnap.id, memberSnap.data()!);
          if (member.role !== 'kid') {
            throw new StoreError('member_not_kid', `Member "${existing.kidId}" is not a Kid.`);
          }

          assertCents(existing.rewardCents);
          const goalBalances = goalsSnap.docs.map(
            (doc) => parseGoalRecord(doc.id, doc.data()).balanceCents
          );
          const oldBalanceCents = computeKidTotalBalanceCents(
            member.spendableCents,
            member.vaultCents,
            goalBalances
          );
          const newBalanceCents = oldBalanceCents + existing.rewardCents;
          const choreTitle =
            choreSnap.exists && choreSnap.data()
              ? parseChoreRecord(choreSnap.id, choreSnap.data()!).name
              : 'Chore';

          const updatedCompletion: CompletionRecord = {
            id: existing.id,
            choreId: existing.choreId,
            kidId: existing.kidId,
            date: existing.date,
            mode: existing.mode,
            status: 'approved',
            rewardCents: existing.rewardCents,
            submittedAt: existing.submittedAt,
            decidedAt: input.decidedAt,
            decidedBy: input.decidedBy
          };

          const ledgerId = makeCompletionLedgerId(existing.id);
          const ledgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerId);
          const ledgerEntry: LedgerEntryRecord = {
            id: ledgerId,
            kidId: existing.kidId,
            place: 'spendable',
            amountCents: existing.rewardCents,
            kind: 'chore_reward',
            refId: existing.id,
            note: choreTitle,
            by: input.decidedBy,
            at: input.decidedAt
          };

          const updatedMember: MemberRecord = {
            ...member,
            spendableCents: member.spendableCents + existing.rewardCents
          };

          const celebrationRef = input.celebrationId
            ? firestore.collection(COLLECTIONS.celebrations).doc(input.celebrationId)
            : firestore.collection(COLLECTIONS.celebrations).doc();
          const celebration: CelebrationRecord = {
            id: celebrationRef.id,
            kidId: existing.kidId,
            kind: 'approval',
            payload: {
              source: 'completion',
              refId: existing.id,
              title: choreTitle,
              amountCents: existing.rewardCents,
              oldBalanceCents,
              newBalanceCents
            },
            createdAt: input.decidedAt
          };

          // Strict tx.create() on deterministic ledger key enforces idempotency against double payment.
          tx.create(ledgerRef, serializeLedgerEntryRecord(ledgerEntry));
          tx.set(completionRef, serializeCompletionRecord(updatedCompletion));
          tx.update(memberRef, { spendableCents: updatedMember.spendableCents });
          tx.set(celebrationRef, serializeCelebrationRecord(celebration));
          tx.update(famRef, { rev: family.rev + 1 });

          return {
            completion: updatedCompletion,
            ledgerEntry,
            celebration,
            member: updatedMember
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'A ledger entry already exists for this completion.'
          );
        }
        throw error;
      }
    },

    async createRequest(input: CreateRequestInput): Promise<RequestRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const kidRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
      const requestRef = input.id
        ? firestore.collection(COLLECTIONS.requests).doc(input.id)
        : firestore.collection(COLLECTIONS.requests).doc();

      return firestore.runTransaction(async (tx) => {
        const [famSnap, kidSnap] = await Promise.all([tx.get(famRef), tx.get(kidRef)]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!kidSnap.exists || !kidSnap.data()) {
          throw new StoreError('member_not_found', `Member "${input.kidId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const kid = parseMemberRecord(kidSnap.id, kidSnap.data()!);
        if (kid.role !== 'kid') {
          throw new StoreError('member_not_kid', `Member "${input.kidId}" is not a Kid.`);
        }
        if (kid.archivedAt !== undefined) {
          throw new StoreError('member_archived', `Kid "${input.kidId}" is archived.`);
        }

        const record: RequestRecord = {
          id: requestRef.id,
          kidId: kid.id,
          kind: input.kind,
          name: input.name,
          icon: input.icon,
          amountCents: input.amountCents,
          status: 'pending',
          createdAt: input.createdAt
        };

        tx.set(requestRef, serializeRequestRecord(record));
        tx.update(famRef, { rev: family.rev + 1 });
        return record;
      });
    },

    async getRequest(requestId: string): Promise<RequestRecord | null> {
      const snap = await resolveDb().collection(COLLECTIONS.requests).doc(requestId).get();
      if (!snap.exists || !snap.data()) {
        return null;
      }
      return parseRequestRecord(snap.id, snap.data()!);
    },

    async listPendingRequests(options: { kidId?: string } = {}): Promise<RequestRecord[]> {
      const snap = await resolveDb()
        .collection(COLLECTIONS.requests)
        .where('status', '==', 'pending')
        .get();
      let items = snap.docs.map((doc) => parseRequestRecord(doc.id, doc.data()));
      if (options.kidId !== undefined) {
        items = items.filter((item) => item.kidId === options.kidId);
      }
      return items.sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
      );
    },

    async listRequestsForKid(
      kidId: string,
      options: { status?: RequestStatus } = {}
    ): Promise<RequestRecord[]> {
      const snap = await resolveDb()
        .collection(COLLECTIONS.requests)
        .where('kidId', '==', kidId)
        .get();
      let items = snap.docs.map((doc) => parseRequestRecord(doc.id, doc.data()));
      if (options.status !== undefined) {
        items = items.filter((item) => item.status === options.status);
      }
      return items.sort(
        (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
      );
    },

    async cancelRequest(input: CancelRequestInput): Promise<RequestRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const requestRef = firestore.collection(COLLECTIONS.requests).doc(input.requestId);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, reqSnap] = await Promise.all([tx.get(famRef), tx.get(requestRef)]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!reqSnap.exists || !reqSnap.data()) {
          throw new StoreError('request_not_found', `Request "${input.requestId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseRequestRecord(reqSnap.id, reqSnap.data()!);
        if (existing.kidId !== input.kidId) {
          throw new StoreError(
            'request_not_owner',
            'Only the kid who created this request can cancel it.'
          );
        }
        if (existing.status !== 'pending') {
          throw new StoreError('request_not_pending', 'Only pending requests can be cancelled.');
        }

        const updated: RequestRecord = {
          ...existing,
          status: 'cancelled',
          decidedAt: input.decidedAt,
          decidedBy: input.kidId
        };

        tx.set(requestRef, serializeRequestRecord(updated));
        tx.update(famRef, { rev: family.rev + 1 });
        return updated;
      });
    },

    async rejectRequest(input: RejectRequestInput): Promise<RequestRecord> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const requestRef = firestore.collection(COLLECTIONS.requests).doc(input.requestId);

      return firestore.runTransaction(async (tx) => {
        const [famSnap, reqSnap] = await Promise.all([tx.get(famRef), tx.get(requestRef)]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!reqSnap.exists || !reqSnap.data()) {
          throw new StoreError('request_not_found', `Request "${input.requestId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseRequestRecord(reqSnap.id, reqSnap.data()!);
        if (existing.status !== 'pending') {
          throw new StoreError('request_not_pending', 'Only pending requests can be rejected.');
        }

        const updated: RequestRecord = {
          ...existing,
          status: 'rejected',
          decidedAt: input.decidedAt,
          decidedBy: input.decidedBy
        };

        tx.set(requestRef, serializeRequestRecord(updated));
        tx.update(famRef, { rev: family.rev + 1 });
        return updated;
      });
    },

    async approveDidRequest(input: ApproveDidRequestInput): Promise<ApproveDidRequestResult> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const requestRef = firestore.collection(COLLECTIONS.requests).doc(input.requestId);

      try {
        return await firestore.runTransaction(async (tx) => {
          const [famSnap, reqSnap] = await Promise.all([tx.get(famRef), tx.get(requestRef)]);
          if (!famSnap.exists || !famSnap.data()) {
            throw new StoreError('family_not_found', 'Family has not been set up.');
          }
          if (!reqSnap.exists || !reqSnap.data()) {
            throw new StoreError(
              'request_not_found',
              `Request "${input.requestId}" does not exist.`
            );
          }

          const family = parseFamilyRecord(famSnap.data()!);
          const existing = parseRequestRecord(reqSnap.id, reqSnap.data()!);
          if (existing.kind !== 'did') {
            throw new StoreError(
              'request_wrong_kind',
              'Only "Already did it" requests can be approved and paid directly.'
            );
          }
          if (existing.status !== 'pending') {
            throw new StoreError('request_not_pending', 'Only pending requests can be approved.');
          }

          const finalAmountCents = input.approvedAmountCents ?? existing.amountCents;
          assertCents(finalAmountCents);
          if (
            finalAmountCents < REQUEST_AMOUNT_MIN_CENTS ||
            finalAmountCents > REQUEST_AMOUNT_MAX_CENTS
          ) {
            throw new RangeError(
              `Approved amount must be between ${REQUEST_AMOUNT_MIN_CENTS} and ${REQUEST_AMOUNT_MAX_CENTS} cents.`
            );
          }

          const memberRef = firestore.collection(COLLECTIONS.members).doc(existing.kidId);
          const goalsQuery = firestore
            .collection(COLLECTIONS.goals)
            .where('kidId', '==', existing.kidId);

          const [memberSnap, goalsSnap] = await Promise.all([
            tx.get(memberRef),
            tx.get(goalsQuery)
          ]);
          if (!memberSnap.exists || !memberSnap.data()) {
            throw new StoreError('member_not_found', `Member "${existing.kidId}" does not exist.`);
          }

          const member = parseMemberRecord(memberSnap.id, memberSnap.data()!);
          if (member.role !== 'kid') {
            throw new StoreError('member_not_kid', `Member "${existing.kidId}" is not a Kid.`);
          }

          const goalBalances = goalsSnap.docs.map(
            (doc) => parseGoalRecord(doc.id, doc.data()).balanceCents
          );
          const oldBalanceCents = computeKidTotalBalanceCents(
            member.spendableCents,
            member.vaultCents,
            goalBalances
          );
          const newBalanceCents = oldBalanceCents + finalAmountCents;

          const updatedRequest: RequestRecord = {
            ...existing,
            status: 'approved',
            decidedAt: input.decidedAt,
            decidedBy: input.decidedBy,
            approvedAmountCents: finalAmountCents
          };

          const ledgerId = makeRequestLedgerId(existing.id);
          const ledgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerId);
          const ledgerEntry: LedgerEntryRecord = {
            id: ledgerId,
            kidId: existing.kidId,
            place: 'spendable',
            amountCents: finalAmountCents,
            kind: 'request_reward',
            refId: existing.id,
            note: existing.name,
            by: input.decidedBy,
            at: input.decidedAt
          };

          const updatedMember: MemberRecord = {
            ...member,
            spendableCents: member.spendableCents + finalAmountCents
          };

          const celebrationRef = input.celebrationId
            ? firestore.collection(COLLECTIONS.celebrations).doc(input.celebrationId)
            : firestore.collection(COLLECTIONS.celebrations).doc();
          const celebration: CelebrationRecord = {
            id: celebrationRef.id,
            kidId: existing.kidId,
            kind: 'approval',
            payload: {
              source: 'request',
              refId: existing.id,
              title: existing.name,
              amountCents: finalAmountCents,
              oldBalanceCents,
              newBalanceCents
            },
            createdAt: input.decidedAt
          };

          // Strict tx.create() on deterministic ledger key enforces idempotency against double payment.
          tx.create(ledgerRef, serializeLedgerEntryRecord(ledgerEntry));
          tx.set(requestRef, serializeRequestRecord(updatedRequest));
          tx.update(memberRef, { spendableCents: updatedMember.spendableCents });
          tx.set(celebrationRef, serializeCelebrationRecord(celebration));
          tx.update(famRef, { rev: family.rev + 1 });

          return {
            request: updatedRequest,
            ledgerEntry,
            celebration,
            member: updatedMember
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'A ledger entry already exists for this request.'
          );
        }
        throw error;
      }
    },

    async convertWantRequestToChore(
      input: ConvertWantRequestToChoreInput
    ): Promise<ConvertWantRequestToChoreResult> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const requestRef = firestore.collection(COLLECTIONS.requests).doc(input.requestId);
      const choreRef = input.chore.id
        ? firestore.collection(COLLECTIONS.chores).doc(input.chore.id)
        : firestore.collection(COLLECTIONS.chores).doc();

      return firestore.runTransaction(async (tx) => {
        const [famSnap, reqSnap] = await Promise.all([tx.get(famRef), tx.get(requestRef)]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }
        if (!reqSnap.exists || !reqSnap.data()) {
          throw new StoreError('request_not_found', `Request "${input.requestId}" does not exist.`);
        }

        const family = parseFamilyRecord(famSnap.data()!);
        const existing = parseRequestRecord(reqSnap.id, reqSnap.data()!);
        if (existing.kind !== 'want') {
          throw new StoreError(
            'request_wrong_kind',
            'Only "Want to do it" requests can be converted into a chore.'
          );
        }
        if (existing.status !== 'pending') {
          throw new StoreError('request_not_pending', 'Only pending requests can be converted.');
        }

        const chore: ChoreRecord = {
          id: choreRef.id,
          name: input.chore.name,
          icon: input.chore.icon,
          rewardCents: input.chore.rewardCents,
          enabled: input.chore.enabled,
          mode: input.chore.mode,
          kidIds: [...input.chore.kidIds],
          repeat: input.chore.repeat,
          days: [...input.chore.days]
        };
        if (input.chore.startsOn !== undefined) chore.startsOn = input.chore.startsOn;
        if (input.chore.endsOn !== undefined) chore.endsOn = input.chore.endsOn;
        if (input.chore.onceOn !== undefined) chore.onceOn = input.chore.onceOn;
        if (input.chore.penaltyCents !== undefined) chore.penaltyCents = input.chore.penaltyCents;
        if (input.chore.pendingAssignment !== undefined) {
          chore.pendingAssignment = {
            effectiveFrom: input.chore.pendingAssignment.effectiveFrom,
            mode: input.chore.pendingAssignment.mode,
            kidIds: [...input.chore.pendingAssignment.kidIds]
          };
        }

        const updatedRequest: RequestRecord = {
          ...existing,
          status: 'approved',
          decidedAt: input.decidedAt,
          decidedBy: input.decidedBy,
          createdChoreId: chore.id
        };

        tx.set(choreRef, serializeChoreRecord(chore));
        tx.set(requestRef, serializeRequestRecord(updatedRequest));
        tx.update(famRef, { rev: family.rev + 1 });

        return {
          request: updatedRequest,
          chore
        };
      });
    },

    async listUnseenCelebrationsForKid(kidId: string): Promise<CelebrationRecord[]> {
      const snap = await resolveDb()
        .collection(COLLECTIONS.celebrations)
        .where('kidId', '==', kidId)
        .get();
      return snap.docs
        .map((doc) => parseCelebrationRecord(doc.id, doc.data()))
        .filter((item) => item.seenAt === undefined)
        .sort(compareCelebrations);
    },

    async markCelebrationsSeen(
      kidId: string,
      celebrationIds: readonly string[],
      seenAt: string
    ): Promise<number> {
      const uniqueIds = Array.from(
        new Set(celebrationIds.map((id) => id.trim()).filter((id) => id.length > 0))
      );
      if (uniqueIds.length === 0) {
        return 0;
      }

      const firestore = resolveDb();
      const famRef = familyRef(firestore);
      const refs = uniqueIds.map((id) => firestore.collection(COLLECTIONS.celebrations).doc(id));

      return firestore.runTransaction(async (tx) => {
        const [famSnap, ...snaps] = await Promise.all([
          tx.get(famRef),
          ...refs.map((ref) => tx.get(ref))
        ]);
        if (!famSnap.exists || !famSnap.data()) {
          throw new StoreError('family_not_found', 'Family has not been set up.');
        }

        const family = parseFamilyRecord(famSnap.data()!);
        let updatedCount = 0;

        for (let i = 0; i < snaps.length; i++) {
          const snap = snaps[i];
          if (!snap.exists || !snap.data()) {
            continue;
          }
          const record = parseCelebrationRecord(snap.id, snap.data()!);
          if (record.kidId !== kidId || record.seenAt !== undefined) {
            continue;
          }
          tx.update(refs[i], { seenAt });
          updatedCount += 1;
        }

        if (updatedCount > 0) {
          tx.update(famRef, { rev: family.rev + 1 });
        }
        return updatedCount;
      });
    },

    async listLedgerEntries(options: ListLedgerEntriesOptions = {}): Promise<LedgerEntryRecord[]> {
      const collection = resolveDb().collection(COLLECTIONS.ledger);
      const snap =
        options.kidId !== undefined
          ? await collection.where('kidId', '==', options.kidId).get()
          : await collection.get();

      let entries = snap.docs.map((doc) => parseLedgerEntryRecord(doc.id, doc.data()));
      if (options.place !== undefined) {
        entries = entries.filter((entry) => entry.place === options.place);
      }
      if (options.goalId !== undefined) {
        entries = entries.filter((entry) => entry.goalId === options.goalId);
      }
      entries.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
      if (options.limit !== undefined && options.limit >= 0) {
        return entries.slice(0, options.limit);
      }
      return entries;
    },

    async listGoals(options: ListGoalsOptions = {}): Promise<GoalRecord[]> {
      const includeArchived = options.includeArchived ?? true;
      const collection = resolveDb().collection(COLLECTIONS.goals);
      const snap =
        options.kidId !== undefined
          ? await collection.where('kidId', '==', options.kidId).get()
          : await collection.get();

      const goals = snap.docs.map((doc) => parseGoalRecord(doc.id, doc.data()));
      return includeArchived ? goals : goals.filter((goal) => goal.archivedAt === undefined);
    },

    async createSession(input: CreateSessionInput): Promise<SessionRecord> {
      const firestore = resolveDb();
      const ref = firestore.collection(COLLECTIONS.sessions).doc(input.tokenHash);
      await firestore.runTransaction(async (tx) => {
        await incrementFamilyRevision(tx, firestore);
        tx.set(ref, serializeSessionRecord(input));
      });
      return { ...input };
    },

    async getSession(tokenHash: string): Promise<SessionRecord | null> {
      const snap = await resolveDb().collection(COLLECTIONS.sessions).doc(tokenHash).get();
      if (!snap.exists || !snap.data()) {
        return null;
      }
      return parseSessionRecord(snap.id, snap.data()!);
    },

    async getSessionById(sessionId: string): Promise<SessionRecord | null> {
      const snap = await resolveDb()
        .collection(COLLECTIONS.sessions)
        .where('id', '==', sessionId)
        .limit(1)
        .get();
      if (snap.empty) {
        return null;
      }
      const doc = snap.docs[0];
      return parseSessionRecord(doc.id, doc.data());
    },

    async listSessions(): Promise<SessionRecord[]> {
      const snap = await resolveDb().collection(COLLECTIONS.sessions).get();
      return snap.docs.map((doc) => parseSessionRecord(doc.id, doc.data()));
    },

    async updateSession(
      tokenHash: string,
      patch: UpdateSessionPatch
    ): Promise<SessionRecord | null> {
      const firestore = resolveDb();
      const ref = firestore.collection(COLLECTIONS.sessions).doc(tokenHash);

      return firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists || !snap.data()) {
          return null;
        }
        const existing = parseSessionRecord(snap.id, snap.data()!);
        const updated: SessionRecord = { ...existing };

        if (patch.memberId !== undefined) updated.memberId = patch.memberId;
        if (patch.lockedKidId !== undefined) updated.lockedKidId = patch.lockedKidId;
        if (patch.activeMemberId !== undefined) updated.activeMemberId = patch.activeMemberId;
        if (patch.parentUnlockedAt !== undefined) updated.parentUnlockedAt = patch.parentUnlockedAt;
        if (patch.expiresAt !== undefined) updated.expiresAt = patch.expiresAt;
        if (patch.lastSeenAt !== undefined) updated.lastSeenAt = patch.lastSeenAt;
        if (patch.label === null) {
          delete updated.label;
        } else if (patch.label !== undefined) {
          updated.label = patch.label;
        }

        if (
          updated.memberId !== existing.memberId ||
          updated.lockedKidId !== existing.lockedKidId ||
          updated.activeMemberId !== existing.activeMemberId ||
          updated.label !== existing.label ||
          (updated.parentUnlockedAt === null) !== (existing.parentUnlockedAt === null)
        ) {
          await incrementFamilyRevision(tx, firestore);
        }
        tx.set(ref, serializeSessionRecord(updated));
        return updated;
      });
    },

    async deleteSession(tokenHash: string): Promise<boolean> {
      const firestore = resolveDb();
      const ref = firestore.collection(COLLECTIONS.sessions).doc(tokenHash);
      return firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          return false;
        }
        await incrementFamilyRevision(tx, firestore);
        tx.delete(ref);
        return true;
      });
    },

    async deleteSessionById(sessionId: string): Promise<boolean> {
      const firestore = resolveDb();
      const snap = await firestore
        .collection(COLLECTIONS.sessions)
        .where('id', '==', sessionId)
        .limit(1)
        .get();
      if (snap.empty) {
        return false;
      }
      return firestore.runTransaction(async (tx) => {
        const ref = snap.docs[0].ref;
        if (!(await tx.get(ref)).exists) {
          return false;
        }
        await incrementFamilyRevision(tx, firestore);
        tx.delete(ref);
        return true;
      });
    },

    async replaceSession(
      oldTokenHash: string,
      newSession: CreateSessionInput
    ): Promise<SessionRecord> {
      const firestore = resolveDb();
      const oldRef = firestore.collection(COLLECTIONS.sessions).doc(oldTokenHash);
      const newRef = firestore.collection(COLLECTIONS.sessions).doc(newSession.tokenHash);

      return firestore.runTransaction(async (tx) => {
        await incrementFamilyRevision(tx, firestore);
        tx.delete(oldRef);
        tx.set(newRef, serializeSessionRecord(newSession));
        return { ...newSession };
      });
    },

    async createDeviceLink(input: CreateDeviceLinkInput): Promise<DeviceLinkRecord> {
      const record: DeviceLinkRecord = {
        codeHash: input.codeHash,
        lockedKidId: input.lockedKidId,
        expiresAt: input.expiresAt,
        usedAt: null,
        createdAt: input.createdAt,
        createdBy: input.createdBy
      };
      try {
        const firestore = resolveDb();
        await firestore.runTransaction(async (tx) => {
          await incrementFamilyRevision(tx, firestore);
          tx.create(
            firestore.collection(COLLECTIONS.deviceLinks).doc(input.codeHash),
            serializeDeviceLinkRecord(record)
          );
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError('device_link_already_exists', 'Device link code already exists.');
        }
        throw error;
      }
      return record;
    },

    async getDeviceLink(codeHash: string): Promise<DeviceLinkRecord | null> {
      const snap = await resolveDb().collection(COLLECTIONS.deviceLinks).doc(codeHash).get();
      if (!snap.exists || !snap.data()) {
        return null;
      }
      return parseDeviceLinkRecord(snap.id, snap.data()!);
    },

    async listDeviceLinks(): Promise<DeviceLinkRecord[]> {
      const snap = await resolveDb().collection(COLLECTIONS.deviceLinks).get();
      return snap.docs.map((doc) => parseDeviceLinkRecord(doc.id, doc.data()));
    },

    async redeemDeviceLink(input: RedeemDeviceLinkInput): Promise<RedeemDeviceLinkResult> {
      const firestore = resolveDb();
      const linkRef = firestore.collection(COLLECTIONS.deviceLinks).doc(input.codeHash);
      const newSessionRef = firestore
        .collection(COLLECTIONS.sessions)
        .doc(input.newSession.tokenHash);
      const revokeSessionRef = input.revokeSessionTokenHash
        ? firestore.collection(COLLECTIONS.sessions).doc(input.revokeSessionTokenHash)
        : null;

      return firestore.runTransaction(async (tx) => {
        const linkSnap = await tx.get(linkRef);
        if (!linkSnap.exists || !linkSnap.data()) {
          throw new StoreError('device_link_not_found', 'Device link code was not found.');
        }

        const link = parseDeviceLinkRecord(linkSnap.id, linkSnap.data()!);
        if (link.usedAt !== null) {
          throw new StoreError('device_link_used', 'Device link code has already been used.');
        }

        const nowMs = Date.parse(input.nowIso);
        const expiresMs = Date.parse(link.expiresAt);
        if (!Number.isFinite(expiresMs) || !Number.isFinite(nowMs) || nowMs >= expiresMs) {
          throw new StoreError('device_link_expired', 'Device link code has expired.');
        }

        const updatedLink: DeviceLinkRecord = {
          ...link,
          usedAt: input.nowIso
        };

        await incrementFamilyRevision(tx, firestore);
        tx.update(linkRef, { usedAt: input.nowIso });
        if (revokeSessionRef) {
          tx.delete(revokeSessionRef);
        }
        tx.set(newSessionRef, serializeSessionRecord(input.newSession));

        return {
          link: updatedLink,
          session: { ...input.newSession }
        };
      });
    },

    async consumeRateLimitAttempt(input: ConsumeRateLimitInput): Promise<RateLimitConsumeResult> {
      const firestore = resolveDb();
      const ref = rateLimitRef(firestore, input.scope, input.key);
      const cutoff = input.nowMs - input.windowMs;

      return firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const rawAttempts = snap.exists ? snap.data()?.attempts : undefined;
        const recent = Array.isArray(rawAttempts)
          ? rawAttempts
              .filter(
                (ts): ts is number =>
                  typeof ts === 'number' && Number.isFinite(ts) && ts > cutoff && ts <= input.nowMs
              )
              .sort((a, b) => a - b)
          : [];

        if (recent.length >= input.maxAttempts) {
          const retryAfterMs = Math.max(1, recent[0] + input.windowMs - input.nowMs);
          return { allowed: false, retryAfterMs };
        }

        recent.push(input.nowMs);
        tx.set(ref, {
          scope: input.scope,
          attempts: recent,
          updatedAt: new Date(input.nowMs).toISOString()
        });
        return { allowed: true, retryAfterMs: 0 };
      });
    },

    async resetRateLimit(scope: string, key: string): Promise<void> {
      const ref = rateLimitRef(resolveDb(), scope, key);
      await ref.delete();
    },

    async exportAllFamilyData(): Promise<FamilyDataExport> {
      const firestore = resolveDb();
      const famRef = familyRef(firestore);

      return firestore.runTransaction(
        async (tx) => {
          const [
            familySnap,
            membersSnap,
            choresSnap,
            completionsSnap,
            requestsSnap,
            cashoutsSnap,
            goalsSnap,
            habitsSnap,
            habitChecksSnap,
            ledgerSnap,
            daysSnap,
            celebrationsSnap,
            sessionsSnap,
            deviceLinksSnap,
            jobRunsSnap
          ] = await Promise.all([
            tx.get(famRef),
            tx.get(firestore.collection(COLLECTIONS.members)),
            tx.get(firestore.collection(COLLECTIONS.chores)),
            tx.get(firestore.collection(COLLECTIONS.completions)),
            tx.get(firestore.collection(COLLECTIONS.requests)),
            tx.get(firestore.collection(COLLECTIONS.cashouts)),
            tx.get(firestore.collection(COLLECTIONS.goals)),
            tx.get(firestore.collection(COLLECTIONS.habits)),
            tx.get(firestore.collection(COLLECTIONS.habitChecks)),
            tx.get(firestore.collection(COLLECTIONS.ledger)),
            tx.get(firestore.collection(COLLECTIONS.days)),
            tx.get(firestore.collection(COLLECTIONS.celebrations)),
            tx.get(firestore.collection(COLLECTIONS.sessions)),
            tx.get(firestore.collection(COLLECTIONS.deviceLinks)),
            tx.get(firestore.collection(COLLECTIONS.jobRuns))
          ]);

          const mapRaw = (snap: QuerySnapshot<DocumentData>): ExportedDocument[] =>
            snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

          const family =
            familySnap.exists && familySnap.data() ? parseFamilyRecord(familySnap.data()!) : null;

          return {
            family,
            members: membersSnap.docs.map((doc) => parseMemberRecord(doc.id, doc.data())),
            chores: choresSnap.docs.map((doc) => parseChoreRecord(doc.id, doc.data())),
            completions: mapRaw(completionsSnap),
            requests: mapRaw(requestsSnap),
            cashouts: mapRaw(cashoutsSnap),
            goals: mapRaw(goalsSnap),
            habits: habitsSnap.docs.map((doc) => parseHabitRecord(doc.id, doc.data())),
            habitChecks: mapRaw(habitChecksSnap),
            ledger: mapRaw(ledgerSnap),
            days: mapRaw(daysSnap),
            celebrations: mapRaw(celebrationsSnap),
            sessions: sessionsSnap.docs.map((doc) => parseSessionRecord(doc.id, doc.data())),
            deviceLinks: deviceLinksSnap.docs.map((doc) =>
              parseDeviceLinkRecord(doc.id, doc.data())
            ),
            jobRuns: mapRaw(jobRunsSnap)
          };
        },
        { readOnly: true }
      );
    }
  };
}
