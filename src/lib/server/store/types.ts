import type {
  AccentColorId,
  BeltId,
  BeltStep,
  CashoutStatus,
  ChoreMode,
  ChoreRepeat,
  CompletionStatus,
  DayRecord,
  DayRecordItem,
  DayRecordItemOutcome,
  DayRecordItemSource,
  LedgerEntryKind,
  LedgerPlace,
  LocalDay,
  ManualAdjustmentDirection,
  MemberRole,
  PendingChoreAssignment,
  PinLockoutState,
  RequestKind,
  RequestStatus,
  RolloverJobStep,
  SessionKind,
  StarterChorePreset,
  StarterHabitPreset,
  Weekday
} from '$lib/server/domain';

export const FAMILY_DOC_PATH = 'family/main';

export const COLLECTIONS = Object.freeze({
  members: 'members',
  chores: 'chores',
  completions: 'completions',
  requests: 'requests',
  cashouts: 'cashouts',
  goals: 'goals',
  habits: 'habits',
  habitChecks: 'habitChecks',
  ledger: 'ledger',
  days: 'days',
  celebrations: 'celebrations',
  sessions: 'sessions',
  deviceLinks: 'deviceLinks',
  jobRuns: 'jobRuns',
  rateLimits: 'rateLimits'
});

export type StoreErrorCode =
  | 'family_already_exists'
  | 'family_not_found'
  | 'member_not_found'
  | 'member_not_kid'
  | 'member_not_archived'
  | 'member_archived'
  | 'member_email_conflict'
  | 'chore_not_found'
  | 'chore_not_due'
  | 'chore_not_assigned'
  | 'habit_not_found'
  | 'habit_archived'
  | 'habit_not_assigned'
  | 'habit_limit_exceeded'
  | 'completion_not_found'
  | 'completion_already_exists'
  | 'completion_already_claimed'
  | 'completion_not_owner'
  | 'completion_not_pending'
  | 'completion_stale'
  | 'completion_cannot_redo'
  | 'request_not_found'
  | 'request_not_owner'
  | 'request_not_pending'
  | 'request_wrong_kind'
  | 'goal_not_found'
  | 'goal_not_owner'
  | 'goal_archived'
  | 'goal_target_below_balance'
  | 'goal_already_reached'
  | 'goal_same_target'
  | 'goal_different_kid'
  | 'insufficient_goal_balance'
  | 'goal_empty'
  | 'insufficient_available'
  | 'cashout_not_found'
  | 'cashout_not_pending'
  | 'cashout_below_minimum'
  | 'cashout_exceeds_available'
  | 'ledger_entry_already_exists'
  | 'insufficient_vault_balance'
  | 'negative_balance_not_allowed'
  | 'session_not_found'
  | 'device_link_already_exists'
  | 'device_link_not_found'
  | 'device_link_used'
  | 'device_link_expired'
  | 'invalid_document';

export class StoreError extends Error {
  readonly code: StoreErrorCode;

  constructor(code: StoreErrorCode, message: string) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
  }
}

export interface FamilyRecord {
  name: string;
  timezone: string;
  rev: number;
  beltLadder: BeltStep[];
  lastRolledOverDate?: LocalDay;
  createdAt?: string;
}

export interface MemberAllowance {
  cents: number;
  payday?: Weekday;
}

export interface MemberStreak {
  current: number;
  best: number;
}

export interface MemberRecord {
  id: string;
  role: MemberRole;
  name: string;
  age?: number;
  color: AccentColorId;
  avatar: string;
  email?: string;
  pinHash: string;
  pinFails: number;
  pinLockedUntil: string | null;
  pinLockedPermanent: boolean;
  celebrationsOn: boolean;
  archivedAt?: string;
  allowance: MemberAllowance;
  vaultPct: number;
  minCashoutCents: number;
  allowNegative: boolean;
  habitIds: string[];
  spendableCents: number;
  vaultCents: number;
  streak: MemberStreak;
  perfectDays: number;
  belt: BeltId;
  badges: Record<string, string>;
  createdAt: string;
}

export interface ChoreRecord {
  id: string;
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
  pendingAssignment?: PendingChoreAssignment;
  archivedAt?: string;
}

export interface CompletionRecord {
  id: string;
  choreId: string;
  kidId: string;
  date: LocalDay;
  mode: ChoreMode;
  status: CompletionStatus;
  rewardCents: number;
  penaltyCents?: number;
  submittedAt: string;
  decidedAt?: string;
  decidedBy?: string;
  reason?: string;
  cannotRedo?: boolean;
}

export interface RequestRecord {
  id: string;
  kidId: string;
  kind: RequestKind;
  name: string;
  icon: string;
  amountCents: number;
  status: RequestStatus;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  approvedAmountCents?: number;
  createdChoreId?: string;
}

export interface LedgerEntryRecord {
  id: string;
  kidId: string;
  place: LedgerPlace;
  goalId?: string;
  amountCents: number;
  kind: LedgerEntryKind;
  refId?: string;
  note?: string;
  by?: string;
  at: string;
}

export interface GoalRecord {
  id: string;
  kidId: string;
  name: string;
  targetCents: number;
  balanceCents: number;
  archivedAt?: string;
}

export interface CashoutRecord {
  id: string;
  kidId: string;
  amountCents: number;
  vaultShareCents: number;
  status: CashoutStatus;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
}

export type CelebrationKind = 'approval' | 'badge' | 'belt';

export interface ApprovalCelebrationPayload {
  source: 'completion' | 'request';
  refId: string;
  title: string;
  amountCents: number;
  oldBalanceCents: number;
  newBalanceCents: number;
}

export type CelebrationRecord =
  | {
      id: string;
      kidId: string;
      kind: 'approval';
      payload: ApprovalCelebrationPayload;
      createdAt: string;
      seenAt?: string;
    }
  | {
      id: string;
      kidId: string;
      kind: 'badge';
      payload: Record<string, unknown>;
      createdAt: string;
      seenAt?: string;
    }
  | {
      id: string;
      kidId: string;
      kind: 'belt';
      payload: Record<string, unknown>;
      createdAt: string;
      seenAt?: string;
    };

export interface HabitRecord {
  id: string;
  name: string;
  icon: string;
  starter: boolean;
  archivedAt?: string;
}

export interface HabitCheckRecord {
  id: string;
  kidId: string;
  habitId: string;
  date: LocalDay;
  checkedAt: string;
  checkedBy: string;
}

export interface SetHabitCheckInput {
  kidId: string;
  habitId: string;
  date: LocalDay;
  checked: boolean;
  checkedBy: string;
  checkedAt: string;
}

export interface SetHabitCheckResult {
  id: string;
  kidId: string;
  habitId: string;
  date: LocalDay;
  checked: boolean;
  changed: boolean;
  record: HabitCheckRecord | null;
}

export interface SessionRecord {
  id: string;
  tokenHash: string;
  kind: SessionKind;
  memberId: string | null;
  lockedKidId: string | null;
  activeMemberId: string | null;
  parentUnlockedAt: string | null;
  expiresAt: string;
  lastSeenAt: string;
  createdAt: string;
  email?: string;
  displayName?: string;
  label?: string;
}

export interface DeviceLinkRecord {
  codeHash: string;
  lockedKidId: string | null;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
  createdBy: string;
}

export interface ExportedDocument extends Record<string, unknown> {
  id: string;
}

export interface FamilyDataExport {
  family: FamilyRecord | null;
  members: MemberRecord[];
  chores: ChoreRecord[];
  completions: ExportedDocument[];
  requests: ExportedDocument[];
  cashouts: ExportedDocument[];
  goals: ExportedDocument[];
  habits: HabitRecord[];
  habitChecks: ExportedDocument[];
  ledger: ExportedDocument[];
  days: ExportedDocument[];
  celebrations: ExportedDocument[];
  sessions: SessionRecord[];
  deviceLinks: DeviceLinkRecord[];
  jobRuns: ExportedDocument[];
}

export interface SetupParentInput {
  id?: string;
  name: string;
  email: string;
  color: AccentColorId;
  avatar: string;
  pinHash: string;
}

export interface SetupKidInput {
  id?: string;
  name: string;
  age?: number;
  color: AccentColorId;
  avatar: string;
  pinHash: string;
}

export interface CreateFamilySetupInput {
  family: {
    name: string;
    timezone: string;
    beltLadder?: BeltStep[];
    createdAt: string;
  };
  parent: SetupParentInput;
  kids: SetupKidInput[];
  starterChores?: readonly StarterChorePreset[];
  starterHabits?: readonly StarterHabitPreset[];
  parentSessionTokenHash?: string;
}

export interface CreateFamilySetupResult {
  family: FamilyRecord;
  parent: MemberRecord;
  kids: MemberRecord[];
  chores: ChoreRecord[];
  habits: HabitRecord[];
}

export interface UpdateFamilySettingsPatch {
  name?: string;
  timezone?: string;
  beltLadder?: BeltStep[];
  lastRolledOverDate?: LocalDay;
}

export interface CreateMemberInput {
  id?: string;
  role: MemberRole;
  name: string;
  age?: number;
  color: AccentColorId;
  avatar: string;
  email?: string;
  pinHash: string;
  celebrationsOn?: boolean;
  allowance?: MemberAllowance;
  vaultPct?: number;
  minCashoutCents?: number;
  allowNegative?: boolean;
  createdAt: string;
}

export interface UpdateMemberPatch {
  name?: string;
  age?: number | null;
  color?: AccentColorId;
  avatar?: string;
  email?: string | null;
  pinHash?: string;
  pinFails?: number;
  pinLockedUntil?: string | null;
  pinLockedPermanent?: boolean;
  celebrationsOn?: boolean;
  archivedAt?: string | null;
  allowance?: MemberAllowance;
  vaultPct?: number;
  minCashoutCents?: number;
  allowNegative?: boolean;
  habitIds?: string[];
}

export interface CreateChoreInput {
  id?: string;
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
  pendingAssignment?: PendingChoreAssignment;
}

export interface UpdateChorePatch {
  name?: string;
  icon?: string;
  rewardCents?: number;
  enabled?: boolean;
  mode?: ChoreMode;
  kidIds?: string[];
  repeat?: ChoreRepeat;
  days?: Weekday[];
  startsOn?: LocalDay | null;
  endsOn?: LocalDay | null;
  onceOn?: LocalDay | null;
  penaltyCents?: number | null;
  pendingAssignment?: PendingChoreAssignment | null;
  archivedAt?: string | null;
}

export interface SubmitCompletionInput {
  choreId: string;
  kidId: string;
  date: LocalDay;
  submittedAt: string;
}

export interface UndoCompletionInput {
  completionId: string;
  kidId: string;
}

export interface SendBackCompletionInput {
  completionId: string;
  decidedBy: string;
  decidedAt: string;
  today?: LocalDay;
  reason?: string;
  expectedSubmittedAt?: string;
  expectedKidId?: string;
}

export interface ApproveCompletionInput {
  completionId: string;
  decidedBy: string;
  decidedAt: string;
  celebrationId?: string;
  expectedSubmittedAt?: string;
  expectedKidId?: string;
}

export interface ApproveCompletionResult {
  completion: CompletionRecord;
  ledgerEntry: LedgerEntryRecord;
  celebration: CelebrationRecord;
  member: MemberRecord;
}

export interface CreateRequestInput {
  id?: string;
  kidId: string;
  kind: RequestKind;
  name: string;
  icon: string;
  amountCents: number;
  createdAt: string;
}

export interface CancelRequestInput {
  requestId: string;
  kidId: string;
  decidedAt: string;
}

export interface RejectRequestInput {
  requestId: string;
  decidedBy: string;
  decidedAt: string;
}

export interface ApproveDidRequestInput {
  requestId: string;
  decidedBy: string;
  decidedAt: string;
  approvedAmountCents?: number;
  celebrationId?: string;
}

export interface ApproveDidRequestResult {
  request: RequestRecord;
  ledgerEntry: LedgerEntryRecord;
  celebration: CelebrationRecord;
  member: MemberRecord;
}

export interface ConvertWantRequestToChoreInput {
  requestId: string;
  decidedBy: string;
  decidedAt: string;
  chore: CreateChoreInput;
}

export interface ConvertWantRequestToChoreResult {
  request: RequestRecord;
  chore: ChoreRecord;
}

export interface ListLedgerEntriesOptions {
  kidId?: string;
  place?: LedgerPlace;
  goalId?: string;
  limit?: number;
}

export interface ListGoalsOptions {
  kidId?: string;
  includeArchived?: boolean;
}

export interface ListCashoutsOptions {
  kidId?: string;
  status?: CashoutStatus;
}

export interface CreateGoalInput {
  id?: string;
  kidId: string;
  name: string;
  targetCents: number;
}

export interface UpdateGoalInput {
  goalId: string;
  kidId?: string;
  name?: string;
  targetCents?: number;
  allowTargetBelowBalance?: boolean;
}

export interface DepositToGoalInput {
  goalId: string;
  kidId: string;
  amountCents: number;
  at: string;
  by?: string;
  depositId?: string;
  note?: string;
}

export interface DepositToGoalResult {
  goal: GoalRecord;
  member: MemberRecord;
  depositedCents: number;
  availableBeforeCents: number;
  remainingBeforeCents: number;
  spendableLedgerEntry: LedgerEntryRecord;
  goalLedgerEntry: LedgerEntryRecord;
}

export interface MoveGoalMoneyToGoalStoreInput {
  sourceGoalId: string;
  targetGoalId: string;
  amountCents: number;
  by: string;
  at: string;
  transferId?: string;
  note?: string;
}

export interface MoveGoalMoneyToGoalStoreResult {
  sourceGoal: GoalRecord;
  targetGoal: GoalRecord;
  sourceLedgerEntry: LedgerEntryRecord;
  targetLedgerEntry: LedgerEntryRecord;
}

export interface MoveGoalMoneyToVaultStoreInput {
  goalId: string;
  amountCents: number;
  by: string;
  at: string;
  transferId?: string;
  note?: string;
}

export interface MoveGoalMoneyToVaultStoreResult {
  goal: GoalRecord;
  member: MemberRecord;
  goalLedgerEntry: LedgerEntryRecord;
  vaultLedgerEntry: LedgerEntryRecord;
}

export interface PayoutGoalStoreInput {
  goalId: string;
  archiveAfter?: boolean;
  by: string;
  at: string;
  payoutId?: string;
  note?: string;
}

export interface PayoutGoalStoreResult {
  goal: GoalRecord;
  paidOutCents: number;
  ledgerEntry: LedgerEntryRecord;
}

export interface ArchiveGoalStoreInput {
  goalId: string;
  by: string;
  archivedAt: string;
}

export interface RequestCashoutInput {
  id?: string;
  kidId: string;
  amountCents: number;
  createdAt: string;
}

export interface ApproveCashoutInput {
  cashoutId: string;
  decidedBy: string;
  decidedAt: string;
}

export interface ApproveCashoutResult {
  cashout: CashoutRecord;
  kidCashCents: number;
  spendableLedgerEntry: LedgerEntryRecord;
  vaultLedgerEntry: LedgerEntryRecord | null;
  member: MemberRecord;
}

export interface DenyCashoutInput {
  cashoutId: string;
  decidedBy: string;
  decidedAt: string;
}

export interface UpdateKidMoneyRulesInput {
  kidId: string;
  vaultPct: number;
  minCashoutCents: number;
  allowNegative: boolean;
}

export interface ReleaseVaultToSpendableInput {
  kidId: string;
  amountCents: number;
  by: string;
  at: string;
  operationId?: string;
  note?: string;
}

export interface ReleaseVaultToSpendableResult {
  member: MemberRecord;
  vaultOutEntry: LedgerEntryRecord;
  spendableInEntry: LedgerEntryRecord;
}

export interface PayoutVaultInput {
  kidId: string;
  amountCents: number;
  by: string;
  at: string;
  operationId?: string;
  note?: string;
}

export interface PayoutVaultResult {
  member: MemberRecord;
  ledgerEntry: LedgerEntryRecord;
}

export interface ApplyManualAdjustmentInput {
  kidId: string;
  direction: ManualAdjustmentDirection;
  amountCents: number;
  note: string;
  by: string;
  at: string;
  operationId?: string;
}

export interface ApplyManualAdjustmentResult {
  member: MemberRecord;
  ledgerEntry: LedgerEntryRecord;
}

export interface CreateHabitInput {
  id?: string;
  name: string;
  icon: string;
  starter: boolean;
}

export type CreateSessionInput = SessionRecord;

export interface UpdateSessionPatch {
  memberId?: string | null;
  lockedKidId?: string | null;
  activeMemberId?: string | null;
  parentUnlockedAt?: string | null;
  expiresAt?: string;
  lastSeenAt?: string;
  label?: string | null;
}

export interface CreateDeviceLinkInput {
  codeHash: string;
  lockedKidId: string | null;
  expiresAt: string;
  createdAt: string;
  createdBy: string;
}

export interface RedeemDeviceLinkInput {
  codeHash: string;
  nowIso: string;
  newSession: CreateSessionInput;
  revokeSessionTokenHash?: string | null;
}

export interface RedeemDeviceLinkResult {
  link: DeviceLinkRecord;
  session: SessionRecord;
}

export interface GetOrCreateParentInput {
  email: string;
  name: string;
  avatar: string;
  createdAt: string;
}

export interface ConsumeRateLimitInput {
  scope: string;
  key: string;
  nowMs: number;
  maxAttempts: number;
  windowMs: number;
}

export interface RateLimitConsumeResult {
  allowed: boolean;
  retryAfterMs: number;
}

export interface CompletePinSwitchInput {
  memberId: string;
  expectedPinHash: string;
  sessionTokenHash: string;
  sessionPatch: UpdateSessionPatch;
  nowIso: string;
}

export type CompletePinSwitchResult =
  | {
      ok: true;
      member: MemberRecord;
      session: SessionRecord;
    }
  | {
      ok: false;
      reason: 'locked' | 'pin_changed' | 'archived' | 'session_missing';
      member: MemberRecord | null;
    };

export type { DayRecord, DayRecordItem, DayRecordItemOutcome, DayRecordItemSource };

export interface JobRunRecord {
  id: string;
  step: RolloverJobStep;
  date: LocalDay;
  ranAt: string;
}

export interface RecordJobRunInput {
  step: RolloverJobStep;
  date: LocalDay;
  ranAt: string;
}

export interface RecordJobRunResult {
  record: JobRunRecord;
  created: boolean;
}

export interface WriteDayRecordResult {
  record: DayRecord;
  created: boolean;
}

export interface ListDayRecordsOptions {
  startDate?: LocalDay;
  endDate?: LocalDay;
}

export interface ChargeMissedPenaltyInput {
  choreId: string;
  choreName: string;
  kidId: string;
  date: LocalDay;
  penaltyCents: number;
  at: string;
}

export interface ChargeMissedPenaltyResult {
  ledgerEntry: LedgerEntryRecord | null;
  member: MemberRecord;
  chargedCents: number;
  created: boolean;
}

export interface PayAllowanceInput {
  kidId: string;
  date: LocalDay;
  amountCents: number;
  at: string;
}

export interface PayAllowanceResult {
  ledgerEntry: LedgerEntryRecord | null;
  member: MemberRecord;
  paidCents: number;
  created: boolean;
}

export interface AdvanceLastRolledOverDateResult {
  family: FamilyRecord;
  advanced: boolean;
}

export interface BeltCelebrationInput {
  id: string;
  belt: BeltId;
  beltName: string;
  previousBelt: BeltId;
  perfectDays: number;
  createdAt: string;
}

export interface BadgeCelebrationInput {
  id: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface ApplyKidProgressionInput {
  kidId: string;
  perfectDays: number;
  streak: MemberStreak;
  belt: BeltId;
  beltCelebration?: BeltCelebrationInput;
  newBadges?: Record<string, string>;
  badgeCelebrations?: readonly BadgeCelebrationInput[];
}

export interface ApplyKidProgressionResult {
  member: MemberRecord;
  changed: boolean;
  beltCelebrationCreated: boolean;
  beltCelebration: CelebrationRecord | null;
  badgeCelebrationsCreated: CelebrationRecord[];
}

export interface AwardKidBadgesInput {
  kidId: string;
  newBadges: Readonly<Record<string, string>>;
  badgeCelebrations: readonly BadgeCelebrationInput[];
}

export interface AwardKidBadgesResult {
  member: MemberRecord;
  awardedKeys: string[];
  badgeCelebrationsCreated: CelebrationRecord[];
  changed: boolean;
}

export interface FamilyStore {
  // Family & live-update revision
  getFamily(): Promise<FamilyRecord | null>;
  getRevision(): Promise<number | null>;
  createFamilySetup(input: CreateFamilySetupInput): Promise<CreateFamilySetupResult>;
  updateFamilySettings(patch: UpdateFamilySettingsPatch): Promise<FamilyRecord>;

  // Members
  getMember(memberId: string): Promise<MemberRecord | null>;
  getMemberByEmail(email: string): Promise<MemberRecord | null>;
  listMembers(options?: { includeArchived?: boolean }): Promise<MemberRecord[]>;
  createMember(input: CreateMemberInput): Promise<MemberRecord>;
  getOrCreateParentByEmail(input: GetOrCreateParentInput): Promise<MemberRecord>;
  updateMember(memberId: string, patch: UpdateMemberPatch): Promise<MemberRecord>;
  updateMemberPinLockout(memberId: string, lockout: PinLockoutState): Promise<MemberRecord>;
  recordMemberPinFailure(memberId: string, nowIso: string): Promise<MemberRecord>;
  completeProfileSwitchWithPin(input: CompletePinSwitchInput): Promise<CompletePinSwitchResult>;
  archiveKid(kidId: string, archivedAt: string): Promise<MemberRecord>;
  permanentlyDeleteArchivedKid(kidId: string): Promise<void>;

  // Chores & habits
  getChore(choreId: string): Promise<ChoreRecord | null>;
  listChores(options?: { includeArchived?: boolean }): Promise<ChoreRecord[]>;
  getHabit(habitId: string): Promise<HabitRecord | null>;
  listHabits(options?: { includeArchived?: boolean }): Promise<HabitRecord[]>;
  createChore(input: CreateChoreInput): Promise<ChoreRecord>;
  updateChore(choreId: string, patch: UpdateChorePatch): Promise<ChoreRecord>;
  setChoreEnabled(choreId: string, enabled: boolean): Promise<ChoreRecord>;
  archiveChore(choreId: string, archivedAt: string): Promise<ChoreRecord>;
  createHabit(input: CreateHabitInput): Promise<HabitRecord>;
  archiveHabit(habitId: string, archivedAt: string): Promise<HabitRecord>;
  ensureStarterHabits(presets: readonly StarterHabitPreset[]): Promise<HabitRecord[]>;
  setKidHabits(kidId: string, habitIds: readonly string[]): Promise<MemberRecord>;
  setHabitCheck(input: SetHabitCheckInput): Promise<SetHabitCheckResult>;
  listHabitChecksForKidInRange(
    kidId: string,
    startDate: LocalDay,
    endDate: LocalDay
  ): Promise<HabitCheckRecord[]>;
  listHabitChecksInRange(startDate: LocalDay, endDate: LocalDay): Promise<HabitCheckRecord[]>;

  // Completions
  getCompletion(completionId: string): Promise<CompletionRecord | null>;
  listCompletionsForDate(date: LocalDay): Promise<CompletionRecord[]>;
  listPendingCompletions(options?: { kidId?: string }): Promise<CompletionRecord[]>;
  listCompletionsForKidOnDate(kidId: string, date: LocalDay): Promise<CompletionRecord[]>;
  submitCompletion(input: SubmitCompletionInput): Promise<CompletionRecord>;
  undoPendingCompletion(input: UndoCompletionInput): Promise<CompletionRecord>;
  sendBackCompletion(input: SendBackCompletionInput): Promise<CompletionRecord>;
  approveCompletion(input: ApproveCompletionInput): Promise<ApproveCompletionResult>;

  // Requests
  createRequest(input: CreateRequestInput): Promise<RequestRecord>;
  getRequest(requestId: string): Promise<RequestRecord | null>;
  listPendingRequests(options?: { kidId?: string }): Promise<RequestRecord[]>;
  listRequestsForKid(kidId: string, options?: { status?: RequestStatus }): Promise<RequestRecord[]>;
  cancelRequest(input: CancelRequestInput): Promise<RequestRecord>;
  rejectRequest(input: RejectRequestInput): Promise<RequestRecord>;
  approveDidRequest(input: ApproveDidRequestInput): Promise<ApproveDidRequestResult>;
  convertWantRequestToChore(
    input: ConvertWantRequestToChoreInput
  ): Promise<ConvertWantRequestToChoreResult>;

  // Celebrations
  listUnseenCelebrationsForKid(kidId: string): Promise<CelebrationRecord[]>;
  markCelebrationsSeen(
    kidId: string,
    celebrationIds: readonly string[],
    seenAt: string
  ): Promise<number>;

  // Goals
  getGoal(goalId: string): Promise<GoalRecord | null>;
  createGoal(input: CreateGoalInput): Promise<GoalRecord>;
  updateGoal(input: UpdateGoalInput): Promise<GoalRecord>;
  depositToGoal(input: DepositToGoalInput): Promise<DepositToGoalResult>;
  moveGoalMoneyToGoal(
    input: MoveGoalMoneyToGoalStoreInput
  ): Promise<MoveGoalMoneyToGoalStoreResult>;
  moveGoalMoneyToVault(
    input: MoveGoalMoneyToVaultStoreInput
  ): Promise<MoveGoalMoneyToVaultStoreResult>;
  payoutGoal(input: PayoutGoalStoreInput): Promise<PayoutGoalStoreResult>;
  archiveGoal(input: ArchiveGoalStoreInput): Promise<GoalRecord>;

  // Ledger, goals & cashouts
  listLedgerEntries(options?: ListLedgerEntriesOptions): Promise<LedgerEntryRecord[]>;
  listGoals(options?: ListGoalsOptions): Promise<GoalRecord[]>;
  getCashout(cashoutId: string): Promise<CashoutRecord | null>;
  listCashouts(options?: ListCashoutsOptions): Promise<CashoutRecord[]>;
  requestCashout(input: RequestCashoutInput): Promise<CashoutRecord>;
  approveCashout(input: ApproveCashoutInput): Promise<ApproveCashoutResult>;
  denyCashout(input: DenyCashoutInput): Promise<CashoutRecord>;

  // Parent money rules, Vault actions & manual adjustments
  updateKidMoneyRules(input: UpdateKidMoneyRulesInput): Promise<MemberRecord>;
  releaseVaultToSpendable(
    input: ReleaseVaultToSpendableInput
  ): Promise<ReleaseVaultToSpendableResult>;
  payoutVault(input: PayoutVaultInput): Promise<PayoutVaultResult>;
  applyManualAdjustment(input: ApplyManualAdjustmentInput): Promise<ApplyManualAdjustmentResult>;

  // Sessions
  createSession(input: CreateSessionInput): Promise<SessionRecord>;
  getSession(tokenHash: string): Promise<SessionRecord | null>;
  getSessionById(sessionId: string): Promise<SessionRecord | null>;
  listSessions(): Promise<SessionRecord[]>;
  updateSession(tokenHash: string, patch: UpdateSessionPatch): Promise<SessionRecord | null>;
  deleteSession(tokenHash: string): Promise<boolean>;
  deleteSessionById(sessionId: string): Promise<boolean>;
  replaceSession(oldTokenHash: string, newSession: CreateSessionInput): Promise<SessionRecord>;

  // Device links
  createDeviceLink(input: CreateDeviceLinkInput): Promise<DeviceLinkRecord>;
  getDeviceLink(codeHash: string): Promise<DeviceLinkRecord | null>;
  listDeviceLinks(): Promise<DeviceLinkRecord[]>;
  redeemDeviceLink(input: RedeemDeviceLinkInput): Promise<RedeemDeviceLinkResult>;

  // Transactional rate limiting
  consumeRateLimitAttempt(input: ConsumeRateLimitInput): Promise<RateLimitConsumeResult>;
  resetRateLimit(scope: string, key: string): Promise<void>;

  // Rollover day records, job runs, penalties & allowance
  getJobRun(step: RolloverJobStep, date: LocalDay): Promise<JobRunRecord | null>;
  recordJobRunIfAbsent(input: RecordJobRunInput): Promise<RecordJobRunResult>;
  getDayRecord(kidId: string, date: LocalDay): Promise<DayRecord | null>;
  listDayRecordsForKid(kidId: string, options?: ListDayRecordsOptions): Promise<DayRecord[]>;
  writeDayRecordIfAbsent(record: DayRecord): Promise<WriteDayRecordResult>;
  updateDayRecord(record: DayRecord): Promise<DayRecord>;
  chargeMissedPenaltyIdempotent(
    input: ChargeMissedPenaltyInput
  ): Promise<ChargeMissedPenaltyResult>;
  payAllowanceIdempotent(input: PayAllowanceInput): Promise<PayAllowanceResult>;
  advanceLastRolledOverDate(date: LocalDay): Promise<AdvanceLastRolledOverDateResult>;

  // Progression (Perfect days, Streaks, Belts, Badges)
  applyKidProgressionUpdate(input: ApplyKidProgressionInput): Promise<ApplyKidProgressionResult>;
  awardKidBadges(input: AwardKidBadgesInput): Promise<AwardKidBadgesResult>;

  // JSON export
  exportAllFamilyData(): Promise<FamilyDataExport>;
}
