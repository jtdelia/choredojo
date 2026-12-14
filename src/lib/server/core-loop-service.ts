import {
  assertCents,
  COMPLETION_REASON_MAX_LENGTH,
  compareLocalDays,
  computeBeltProgressInfo,
  computeKidChoreDayState,
  computeKidTotalBalanceCents,
  computeNextAssignmentUpdate,
  isChoreDueOnDay,
  isEarningLedgerEntry,
  makeCompletionId,
  reconcileFamilyLedgers as reconcileLedgersDomain,
  REQUEST_AMOUNT_MAX_CENTS,
  REQUEST_AMOUNT_MIN_CENTS,
  resolveChoreAssignmentForDay,
  toLocalDay,
  validateChoreInput,
  validateRequestInput,
  type AccentColorId,
  type BeltId,
  type BeltStep,
  type ChoreMode,
  type ChoreRepeat,
  type Clock,
  type LedgerReconciliationResult,
  type LocalDay,
  type RequestKind,
  type Weekday
} from './domain';
import {
  StoreError,
  type CelebrationRecord,
  type ChoreRecord,
  type CompletionRecord,
  type ConvertWantRequestToChoreResult,
  type FamilyRecord,
  type FamilyStore,
  type GoalRecord,
  type LedgerEntryRecord,
  type MemberRecord,
  type RequestRecord,
  type SessionRecord,
  type StoreErrorCode,
  type UpdateChorePatch
} from './store';
import type { ChorePrefillHabitView } from './habits-service';
import { safeErrorCode } from './http-errors';
import type {
  FamilyServiceErrorCode,
  FamilyServiceStore,
  MemberView,
  SessionContext
} from './family-service';

export interface ChoreFormInput {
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

export interface UpdateChoreInput {
  name?: string;
  icon?: string;
  rewardCents?: number;
  enabled?: boolean;
  mode?: ChoreMode;
  kidIds?: readonly string[];
  repeat?: ChoreRepeat;
  days?: readonly Weekday[];
  startsOn?: LocalDay | null;
  endsOn?: LocalDay | null;
  onceOn?: LocalDay | null;
  penaltyCents?: number | null;
}

export interface KidSummary {
  id: string;
  name: string;
  color: AccentColorId;
  avatar: string;
}

export interface ParentChorePendingChangeView {
  effectiveFrom: LocalDay;
  mode: ChoreMode;
  kidIds: string[];
  kids: KidSummary[];
}

export interface ParentChoreItemView {
  id: string;
  name: string;
  icon: string;
  rewardCents: number;
  enabled: boolean;
  mode: ChoreMode;
  kidIds: string[];
  kids: KidSummary[];
  repeat: ChoreRepeat;
  days: Weekday[];
  startsOn?: LocalDay;
  endsOn?: LocalDay;
  onceOn?: LocalDay;
  penaltyCents?: number;
  group: 'daily' | 'weekly';
  dueToday: boolean;
  pendingAssignment: ParentChorePendingChangeView | null;
}

export interface ChorePrefillRequestView {
  id: string;
  kidId: string;
  kidName: string;
  name: string;
  icon: string;
  amountCents: number;
}

export interface ParentChoresViewOptions {
  kidFilter?: string;
  fromRequestId?: string;
  fromHabitId?: string;
}

export interface ParentChoresView {
  today: LocalDay;
  kidFilter: string | null;
  kids: KidSummary[];
  daily: ParentChoreItemView[];
  weekly: ParentChoreItemView[];
  totalCount: number;
  prefillRequest: ChorePrefillRequestView | null;
  prefillHabit: ChorePrefillHabitView | null;
}

export type KidHomeChoreStatus = 'due' | 'pending' | 'approved' | 'sent_back' | 'taken_by_sibling';

export interface KidHomeChoreItemView {
  choreId: string;
  completionId: string;
  name: string;
  icon: string;
  mode: ChoreMode;
  rewardCents: number;
  status: KidHomeChoreStatus;
  countsAsDue: boolean;
  canSubmit: boolean;
  canUndo: boolean;
  submittedAt?: string;
  decidedAt?: string;
  reason?: string;
  takenByKidId?: string;
  takenByName?: string;
  siblingStatus?: 'pending' | 'approved';
}

export interface KidHomeBalanceTileView {
  balanceCents: number;
  spendableCents: number;
  vaultCents: number;
  goalsCents: number;
  todayEarnedCents: number;
}

export interface KidHomeTodayTileView {
  doneCount: number;
  dueCount: number;
  streak: number;
  bestStreak: number;
}

export interface KidHomeBeltTileView {
  belt: BeltId;
  beltName: string;
  perfectDays: number;
  currentBeltMinDays: number;
  nextBelt: BeltId | null;
  nextBeltName: string | null;
  nextBeltDays: number | null;
  daysToNextBelt: number;
}

export interface KidHomeNearestGoalView {
  id: string;
  name: string;
  targetCents: number;
  balanceCents: number;
  remainingCents: number;
  progressPct: number;
}

export interface KidHomeGoalTileView {
  nearestGoal: KidHomeNearestGoalView | null;
}

export interface KidHomeHabitItemView {
  id: string;
  name: string;
  icon: string;
  checked: boolean;
}

export interface KidHomeRequestItemView {
  id: string;
  kind: RequestKind;
  name: string;
  icon: string;
  amountCents: number;
  createdAt: string;
}

export interface KidHomeView {
  today: LocalDay;
  timezone: string;
  kid: KidSummary;
  balanceTile: KidHomeBalanceTileView;
  todayTile: KidHomeTodayTileView;
  beltTile: KidHomeBeltTileView;
  goalTile: KidHomeGoalTileView;
  habits: KidHomeHabitItemView[];
  chores: KidHomeChoreItemView[];
  pendingRequests: KidHomeRequestItemView[];
  unseenCelebrations: CelebrationRecord[];
  celebrationsOn: boolean;
}

export interface CreateKidRequestInput {
  kind: RequestKind;
  name: string;
  icon: string;
  amountCents: number;
}

export interface ApproveCompletionServiceResult {
  completion: CompletionRecord;
  ledgerEntry: LedgerEntryRecord;
  celebration: CelebrationRecord;
  member: MemberView;
}

export interface ApproveDidRequestServiceResult {
  request: RequestRecord;
  ledgerEntry: LedgerEntryRecord;
  celebration: CelebrationRecord;
  member: MemberView;
}

export interface PendingApprovalsCount {
  total: number;
  completions: number;
  requests: number;
  cashouts: number;
}

export interface MarkCelebrationsSeenResult {
  markedCount: number;
}

export interface CompletionVersionExpectation {
  expectedSubmittedAt?: string;
  expectedKidId?: string;
}

export interface ApproveCompletionTarget {
  completionId: string;
  expectedSubmittedAt: string;
  expectedKidId: string;
}

export interface ApproveAllCompletionsOptions {
  kidFilter?: string;
  targets?: readonly ApproveCompletionTarget[];
}

export interface ApproveAllCompletionsResult {
  approvedCount: number;
  totalCents: number;
  completionIds: string[];
}

export interface ApprovalCompletionItemView {
  id: string;
  choreId: string;
  choreName: string;
  choreIcon: string;
  kidId: string;
  kidName: string;
  kidAvatar: string;
  kidColor: AccentColorId;
  date: LocalDay;
  mode: ChoreMode;
  rewardCents: number;
  submittedAt: string;
}

export interface ApprovalRequestItemView {
  id: string;
  kidId: string;
  kidName: string;
  kidAvatar: string;
  kidColor: AccentColorId;
  kind: RequestKind;
  name: string;
  icon: string;
  amountCents: number;
  createdAt: string;
}

export interface ApprovalCashoutItemView {
  id: string;
  kidId: string;
  kidName: string;
  kidAvatar: string;
  kidColor: AccentColorId;
  amountCents: number;
  vaultShareCents: number;
  kidCashCents: number;
  createdAt: string;
}

export interface ApprovalsQueueViewOptions {
  kidFilter?: string;
}

export interface ApprovalsQueueView {
  today: LocalDay;
  kidFilter: string | null;
  kids: KidSummary[];
  completions: ApprovalCompletionItemView[];
  requests: ApprovalRequestItemView[];
  cashouts: ApprovalCashoutItemView[];
  filteredCount: number;
  filteredCompletionsTotalCents: number;
  totalPendingCount: number;
}

export interface ParentAccessContext {
  storedSession: SessionRecord;
  actor: MemberRecord;
  family: FamilyRecord;
}

export interface ActiveKidAccessContext {
  storedSession: SessionRecord;
  kid: MemberRecord;
  family: FamilyRecord;
  today: LocalDay;
}

export interface CoreLoopRuntimeContext {
  store: FamilyServiceStore;
  clock: Clock;
  createError: (code: FamilyServiceErrorCode, message: string) => Error;
  requireStoreMethod: <K extends keyof FamilyStore>(method: K) => FamilyStore[K];
  requireLiveSession: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<SessionRecord>;
  requireParentAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ParentAccessContext>;
  requireActiveKidAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ActiveKidAccessContext>;
  tryParentAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ParentAccessContext | null>;
  toMemberView: (record: MemberRecord, now: Date) => MemberView;
  onChoreChecked?: (event: {
    kid: MemberRecord;
    completion: CompletionRecord;
    family: FamilyRecord;
    now: Date;
  }) => Promise<void>;
  onKidEarnedMoney?: (event: { kid?: MemberRecord; kidId: string; now: Date }) => Promise<void>;
  onPastDayCompletionSentBack?: (event: {
    kidId: string;
    date: LocalDay;
    now: Date;
  }) => Promise<void>;
}

export interface CoreLoopServiceMethods {
  createChore(
    session: SessionContext | null | undefined,
    input: ChoreFormInput
  ): Promise<ChoreRecord>;
  updateChore(
    session: SessionContext | null | undefined,
    choreId: string,
    input: UpdateChoreInput
  ): Promise<ChoreRecord>;
  setChoreEnabled(
    session: SessionContext | null | undefined,
    choreId: string,
    enabled: boolean
  ): Promise<ChoreRecord>;
  archiveChore(session: SessionContext | null | undefined, choreId: string): Promise<ChoreRecord>;
  getParentChoresView(
    session: SessionContext | null | undefined,
    options?: ParentChoresViewOptions
  ): Promise<ParentChoresView>;

  checkChore(
    session: SessionContext | null | undefined,
    choreId: string
  ): Promise<CompletionRecord>;
  undoCompletion(
    session: SessionContext | null | undefined,
    completionId: string
  ): Promise<CompletionRecord>;
  approveCompletion(
    session: SessionContext | null | undefined,
    completionId: string,
    options?: CompletionVersionExpectation
  ): Promise<ApproveCompletionServiceResult>;
  sendBackCompletion(
    session: SessionContext | null | undefined,
    completionId: string,
    reason?: string,
    options?: CompletionVersionExpectation
  ): Promise<CompletionRecord>;
  approveAllCompletions(
    session: SessionContext | null | undefined,
    options?: ApproveAllCompletionsOptions
  ): Promise<ApproveAllCompletionsResult>;
  createRequest(
    session: SessionContext | null | undefined,
    input: CreateKidRequestInput
  ): Promise<RequestRecord>;
  cancelRequest(
    session: SessionContext | null | undefined,
    requestId: string
  ): Promise<RequestRecord>;
  approveDidRequest(
    session: SessionContext | null | undefined,
    requestId: string,
    amountCents?: number
  ): Promise<ApproveDidRequestServiceResult>;
  convertWantRequestToChore(
    session: SessionContext | null | undefined,
    requestId: string,
    choreInput: ChoreFormInput
  ): Promise<ConvertWantRequestToChoreResult>;
  rejectRequest(
    session: SessionContext | null | undefined,
    requestId: string
  ): Promise<RequestRecord>;
  getRequestForChorePrefill(
    session: SessionContext | null | undefined,
    requestId: string
  ): Promise<ChorePrefillRequestView | null>;
  getPendingApprovalsCount(
    session: SessionContext | null | undefined
  ): Promise<PendingApprovalsCount>;
  getApprovalsQueueView(
    session: SessionContext | null | undefined,
    options?: ApprovalsQueueViewOptions
  ): Promise<ApprovalsQueueView>;

  setCelebrationsEnabled(
    session: SessionContext | null | undefined,
    memberId: string,
    enabled: boolean
  ): Promise<MemberView>;
  markCelebrationsSeen(
    session: SessionContext | null | undefined,
    celebrationIds: readonly string[]
  ): Promise<MarkCelebrationsSeenResult>;

  getKidHomeView(session: SessionContext | null | undefined): Promise<KidHomeView>;
  reconcileFamilyLedgers(): Promise<LedgerReconciliationResult>;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

export function normalizeKidFilter(kidFilter: string | undefined): string | null {
  if (typeof kidFilter !== 'string') {
    return null;
  }
  const trimmed = kidFilter.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === 'all') {
    return null;
  }
  return trimmed;
}

function choreGroupForRepeat(repeat: ChoreRepeat): 'daily' | 'weekly' {
  switch (repeat) {
    case 'daily':
    case 'weekdays':
    case 'weekends':
      return 'daily';
    case 'custom':
    case 'once':
      return 'weekly';
    default:
      return assertNever(repeat);
  }
}

function toKidSummary(member: MemberRecord): KidSummary {
  return {
    id: member.id,
    name: member.name,
    color: member.color,
    avatar: member.avatar
  };
}

function buildBeltTile(
  belt: BeltId,
  perfectDays: number,
  ladder: readonly BeltStep[]
): KidHomeBeltTileView {
  const info = computeBeltProgressInfo(belt, perfectDays, ladder);

  return {
    belt: info.belt,
    beltName: info.beltName,
    perfectDays: info.perfectDays,
    currentBeltMinDays: info.currentBeltMinDays,
    nextBelt: info.nextBelt,
    nextBeltName: info.nextBeltName,
    nextBeltDays: info.nextBeltMinDays,
    daysToNextBelt: info.daysToNextBelt
  };
}

function selectNearestGoal(goals: readonly GoalRecord[]): KidHomeNearestGoalView | null {
  let best: { goal: GoalRecord; ratio: number; remaining: number } | null = null;
  for (const goal of goals) {
    if (goal.archivedAt !== undefined || goal.targetCents <= 0) {
      continue;
    }
    const remaining = Math.max(0, goal.targetCents - goal.balanceCents);
    const ratio = Math.min(1, Math.max(0, goal.balanceCents / goal.targetCents));
    const isCloser =
      best === null ||
      ratio > best.ratio ||
      (ratio === best.ratio && remaining < best.remaining) ||
      (ratio === best.ratio &&
        remaining === best.remaining &&
        (goal.name.localeCompare(best.goal.name, 'en-US') < 0 ||
          (goal.name === best.goal.name && goal.id.localeCompare(best.goal.id) < 0)));
    if (isCloser) {
      best = { goal, ratio, remaining };
    }
  }

  if (!best) {
    return null;
  }

  return {
    id: best.goal.id,
    name: best.goal.name,
    targetCents: best.goal.targetCents,
    balanceCents: best.goal.balanceCents,
    remainingCents: best.remaining,
    progressPct: Math.round(best.ratio * 100)
  };
}

function choreStatusSortOrder(status: KidHomeChoreStatus): number {
  switch (status) {
    case 'sent_back':
      return 0;
    case 'due':
      return 1;
    case 'pending':
      return 2;
    case 'approved':
      return 3;
    case 'taken_by_sibling':
      return 4;
    default:
      return assertNever(status);
  }
}

export function mapStoreError(
  error: unknown,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): Error {
  if (!(error instanceof StoreError)) {
    return error instanceof Error ? error : new Error(String(error));
  }

  const code: StoreErrorCode = error.code;
  switch (code) {
    case 'family_not_found':
      return createError('setup_required', error.message);
    case 'family_already_exists':
      return createError('setup_already_completed', error.message);
    case 'member_not_found':
    case 'chore_not_found':
    case 'habit_not_found':
    case 'completion_not_found':
    case 'request_not_found':
    case 'goal_not_found':
    case 'cashout_not_found':
      return createError('not_found', error.message);
    case 'chore_not_assigned':
    case 'habit_not_assigned':
    case 'completion_not_owner':
    case 'request_not_owner':
    case 'goal_not_owner':
    case 'member_archived':
      return createError('forbidden', error.message);
    case 'chore_not_due':
    case 'habit_archived':
    case 'completion_already_exists':
    case 'completion_already_claimed':
    case 'completion_not_pending':
    case 'completion_stale':
    case 'completion_cannot_redo':
    case 'request_not_pending':
    case 'request_wrong_kind':
    case 'goal_archived':
    case 'goal_already_reached':
    case 'insufficient_goal_balance':
    case 'goal_empty':
    case 'insufficient_available':
    case 'cashout_not_pending':
    case 'ledger_entry_already_exists':
    case 'insufficient_vault_balance':
    case 'negative_balance_not_allowed':
    case 'member_not_kid':
    case 'member_not_archived':
    case 'member_email_conflict':
    case 'device_link_already_exists':
      return createError('conflict', error.message);
    case 'device_link_not_found':
    case 'device_link_used':
    case 'device_link_expired':
      return createError('device_link_invalid', error.message);
    case 'session_not_found':
      return createError('unauthenticated', error.message);
    case 'goal_target_below_balance':
    case 'goal_same_target':
    case 'goal_different_kid':
    case 'cashout_below_minimum':
    case 'cashout_exceeds_available':
    case 'habit_limit_exceeded':
    case 'invalid_document':
      return createError('validation_error', error.message);
    default:
      return assertNever(code);
  }
}

function requireNonEmptyId(
  value: string,
  label: string,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length === 0) {
    throw createError('validation_error', `${label} is required.`);
  }
  return trimmed;
}

function normalizeCompletionVersionExpectation(
  options: CompletionVersionExpectation | undefined,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): CompletionVersionExpectation {
  if (options === undefined) {
    return {};
  }
  const normalized: CompletionVersionExpectation = {};
  if (options.expectedSubmittedAt !== undefined) {
    if (
      typeof options.expectedSubmittedAt !== 'string' ||
      options.expectedSubmittedAt.trim().length === 0
    ) {
      throw createError('validation_error', 'Expected submitted timestamp must be non-empty.');
    }
    normalized.expectedSubmittedAt = options.expectedSubmittedAt.trim();
  }
  if (options.expectedKidId !== undefined) {
    if (typeof options.expectedKidId !== 'string' || options.expectedKidId.trim().length === 0) {
      throw createError('validation_error', 'Expected kid ID must be non-empty.');
    }
    normalized.expectedKidId = options.expectedKidId.trim();
  }
  return normalized;
}

export function createCoreLoopMethods(ctx: CoreLoopRuntimeContext): CoreLoopServiceMethods {
  async function assertActiveKidIds(kidIds: readonly string[]): Promise<void> {
    const listMembers = ctx.requireStoreMethod('listMembers');
    const activeMembers = await listMembers({ includeArchived: false });
    const activeKidIds = new Set(
      activeMembers.filter((member) => member.role === 'kid').map((member) => member.id)
    );
    for (const kidId of kidIds) {
      if (!activeKidIds.has(kidId)) {
        throw ctx.createError(
          'validation_error',
          `Assigned kid "${kidId}" does not exist or is not an active kid.`
        );
      }
    }
  }

  function validateChoreOrThrow(input: ChoreFormInput) {
    try {
      return validateChoreInput(input);
    } catch (error) {
      throw ctx.createError(
        'validation_error',
        error instanceof Error ? error.message : 'Invalid chore input.'
      );
    }
  }

  return {
    async createChore(
      session: SessionContext | null | undefined,
      input: ChoreFormInput
    ): Promise<ChoreRecord> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);

      const validated = validateChoreOrThrow(input);
      await assertActiveKidIds(validated.kidIds);

      const createChore = ctx.requireStoreMethod('createChore');
      try {
        return await createChore(validated);
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async updateChore(
      session: SessionContext | null | undefined,
      choreId: string,
      input: UpdateChoreInput
    ): Promise<ChoreRecord> {
      const now = ctx.clock.now();
      const { family } = await ctx.requireParentAccess(session, now);
      const validChoreId = requireNonEmptyId(choreId, 'Chore ID', ctx.createError);
      const today = toLocalDay(now, family.timezone);

      const getChore = ctx.requireStoreMethod('getChore');
      const existing = await getChore(validChoreId);
      if (!existing) {
        throw ctx.createError('not_found', `Chore "${validChoreId}" does not exist.`);
      }
      if (existing.archivedAt !== undefined) {
        throw ctx.createError('conflict', 'Archived chores cannot be edited.');
      }

      const activeToday = resolveChoreAssignmentForDay(existing, today);
      const hasAssignmentEdit = input.mode !== undefined || input.kidIds !== undefined;
      const effectivePendingOrActive =
        existing.pendingAssignment !== undefined &&
        compareLocalDays(today, existing.pendingAssignment.effectiveFrom) < 0
          ? existing.pendingAssignment
          : activeToday;

      const candidateMode = input.mode ?? effectivePendingOrActive.mode;
      const candidateKidIds = input.kidIds ?? effectivePendingOrActive.kidIds;
      const nextRepeat = input.repeat ?? existing.repeat;
      const switchingToOnce = existing.repeat !== 'once' && nextRepeat === 'once';
      const switchingToRepeating = existing.repeat === 'once' && nextRepeat !== 'once';

      const candidateStartsOn =
        input.startsOn === null
          ? undefined
          : input.startsOn !== undefined
            ? input.startsOn
            : switchingToOnce
              ? undefined
              : existing.startsOn;
      const candidateEndsOn =
        input.endsOn === null
          ? undefined
          : input.endsOn !== undefined
            ? input.endsOn
            : switchingToOnce
              ? undefined
              : existing.endsOn;
      const candidateOnceOn =
        input.onceOn === null
          ? undefined
          : input.onceOn !== undefined
            ? input.onceOn
            : switchingToRepeating
              ? undefined
              : existing.onceOn;
      const candidatePenaltyCents =
        input.penaltyCents === null
          ? undefined
          : input.penaltyCents !== undefined
            ? input.penaltyCents
            : switchingToRepeating
              ? undefined
              : existing.penaltyCents;

      const validated = validateChoreOrThrow({
        name: input.name ?? existing.name,
        icon: input.icon ?? existing.icon,
        rewardCents: input.rewardCents ?? existing.rewardCents,
        enabled: input.enabled ?? existing.enabled,
        mode: candidateMode,
        kidIds: candidateKidIds,
        repeat: nextRepeat,
        days: input.days ?? existing.days,
        startsOn: candidateStartsOn,
        endsOn: candidateEndsOn,
        onceOn: candidateOnceOn,
        penaltyCents: candidatePenaltyCents
      });

      if (hasAssignmentEdit) {
        await assertActiveKidIds(validated.kidIds);
      }

      const patch: UpdateChorePatch = {
        name: validated.name,
        icon: validated.icon,
        rewardCents: validated.rewardCents,
        enabled: validated.enabled,
        repeat: validated.repeat,
        days: validated.days,
        startsOn: validated.startsOn ?? null,
        endsOn: validated.endsOn ?? null,
        onceOn: validated.onceOn ?? null,
        penaltyCents: validated.penaltyCents ?? null
      };

      if (hasAssignmentEdit) {
        const assignmentUpdate = computeNextAssignmentUpdate(
          existing,
          { mode: validated.mode, kidIds: validated.kidIds },
          today
        );
        patch.mode = assignmentUpdate.mode;
        patch.kidIds = assignmentUpdate.kidIds;
        patch.pendingAssignment = assignmentUpdate.pendingAssignment ?? null;
      } else if (
        existing.pendingAssignment !== undefined &&
        compareLocalDays(today, existing.pendingAssignment.effectiveFrom) >= 0
      ) {
        patch.mode = activeToday.mode;
        patch.kidIds = activeToday.kidIds;
        patch.pendingAssignment = null;
      }

      const updateChore = ctx.requireStoreMethod('updateChore');
      try {
        return await updateChore(validChoreId, patch);
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async setChoreEnabled(
      session: SessionContext | null | undefined,
      choreId: string,
      enabled: boolean
    ): Promise<ChoreRecord> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);
      const validChoreId = requireNonEmptyId(choreId, 'Chore ID', ctx.createError);
      if (typeof enabled !== 'boolean') {
        throw ctx.createError('validation_error', 'Enabled flag must be a boolean.');
      }

      const getChore = ctx.requireStoreMethod('getChore');
      const existing = await getChore(validChoreId);
      if (!existing) {
        throw ctx.createError('not_found', `Chore "${validChoreId}" does not exist.`);
      }
      if (existing.archivedAt !== undefined) {
        throw ctx.createError('conflict', 'Archived chores cannot be enabled or disabled.');
      }

      const setChoreEnabled = ctx.requireStoreMethod('setChoreEnabled');
      try {
        return await setChoreEnabled(validChoreId, enabled);
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async archiveChore(
      session: SessionContext | null | undefined,
      choreId: string
    ): Promise<ChoreRecord> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);
      const validChoreId = requireNonEmptyId(choreId, 'Chore ID', ctx.createError);

      const archiveChore = ctx.requireStoreMethod('archiveChore');
      try {
        return await archiveChore(validChoreId, now.toISOString());
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async getParentChoresView(
      session: SessionContext | null | undefined,
      options: ParentChoresViewOptions = {}
    ): Promise<ParentChoresView> {
      const now = ctx.clock.now();
      const { family } = await ctx.requireParentAccess(session, now);
      const today = toLocalDay(now, family.timezone);
      const kidFilter = normalizeKidFilter(options.kidFilter);
      const fromRequestId =
        typeof options.fromRequestId === 'string' && options.fromRequestId.trim().length > 0
          ? options.fromRequestId.trim()
          : null;
      const fromHabitId =
        typeof options.fromHabitId === 'string' && options.fromHabitId.trim().length > 0
          ? options.fromHabitId.trim()
          : null;

      const listMembers = ctx.requireStoreMethod('listMembers');
      const listChores = ctx.requireStoreMethod('listChores');
      const getRequest = fromRequestId ? ctx.requireStoreMethod('getRequest') : null;
      const getHabit = fromHabitId ? ctx.requireStoreMethod('getHabit') : null;

      const [activeMembers, chores, prefillReqRecord, prefillHabitRecord] = await Promise.all([
        listMembers({ includeArchived: false }),
        listChores({ includeArchived: false }),
        fromRequestId && getRequest ? getRequest(fromRequestId) : Promise.resolve(null),
        fromHabitId && getHabit ? getHabit(fromHabitId) : Promise.resolve(null)
      ]);

      const kids = activeMembers
        .filter((member) => member.role === 'kid')
        .map(toKidSummary)
        .sort((a, b) => a.name.localeCompare(b.name, 'en-US'));
      const kidById = new Map<string, KidSummary>(kids.map((kid) => [kid.id, kid]));

      const resolveKids = (ids: readonly string[]): KidSummary[] =>
        ids.map((id) => kidById.get(id)).filter((k): k is KidSummary => k !== undefined);

      const daily: ParentChoreItemView[] = [];
      const weekly: ParentChoreItemView[] = [];

      for (const chore of chores) {
        const effective = resolveChoreAssignmentForDay(chore, today);
        const hasFuturePending =
          chore.pendingAssignment !== undefined &&
          compareLocalDays(today, chore.pendingAssignment.effectiveFrom) < 0;
        const pendingAssignment: ParentChorePendingChangeView | null =
          hasFuturePending && chore.pendingAssignment
            ? {
                effectiveFrom: chore.pendingAssignment.effectiveFrom,
                mode: chore.pendingAssignment.mode,
                kidIds: [...chore.pendingAssignment.kidIds],
                kids: resolveKids(chore.pendingAssignment.kidIds)
              }
            : null;

        if (kidFilter !== null) {
          const matchesToday = effective.kidIds.includes(kidFilter);
          const matchesPending =
            pendingAssignment !== null && pendingAssignment.kidIds.includes(kidFilter);
          if (!matchesToday && !matchesPending) {
            continue;
          }
        }

        const group = choreGroupForRepeat(chore.repeat);
        const item: ParentChoreItemView = {
          id: chore.id,
          name: chore.name,
          icon: chore.icon,
          rewardCents: chore.rewardCents,
          enabled: chore.enabled,
          mode: effective.mode,
          kidIds: effective.kidIds,
          kids: resolveKids(effective.kidIds),
          repeat: chore.repeat,
          days: [...chore.days],
          group,
          dueToday: isChoreDueOnDay(chore, today),
          pendingAssignment
        };
        if (chore.startsOn !== undefined) item.startsOn = chore.startsOn;
        if (chore.endsOn !== undefined) item.endsOn = chore.endsOn;
        if (chore.onceOn !== undefined) item.onceOn = chore.onceOn;
        if (chore.penaltyCents !== undefined) item.penaltyCents = chore.penaltyCents;

        switch (group) {
          case 'daily':
            daily.push(item);
            break;
          case 'weekly':
            weekly.push(item);
            break;
          default:
            assertNever(group);
        }
      }

      const sortChores = (a: ParentChoreItemView, b: ParentChoreItemView) =>
        a.name.localeCompare(b.name, 'en-US') || a.id.localeCompare(b.id);
      daily.sort(sortChores);
      weekly.sort(sortChores);

      let prefillRequest: ChorePrefillRequestView | null = null;
      if (
        prefillReqRecord !== null &&
        prefillReqRecord.status === 'pending' &&
        prefillReqRecord.kind === 'want'
      ) {
        const reqKid = kidById.get(prefillReqRecord.kidId);
        if (reqKid) {
          prefillRequest = {
            id: prefillReqRecord.id,
            kidId: reqKid.id,
            kidName: reqKid.name,
            name: prefillReqRecord.name,
            icon: prefillReqRecord.icon,
            amountCents: prefillReqRecord.amountCents
          };
        }
      }

      let prefillHabit: ChorePrefillHabitView | null = null;
      if (prefillHabitRecord !== null && prefillHabitRecord.archivedAt === undefined) {
        const habitKid = kidFilter ? (kidById.get(kidFilter) ?? null) : null;
        prefillHabit = {
          id: prefillHabitRecord.id,
          name: prefillHabitRecord.name,
          icon: prefillHabitRecord.icon,
          kidId: habitKid?.id ?? null,
          kidName: habitKid?.name ?? null
        };
      }

      return {
        today,
        kidFilter,
        kids,
        daily,
        weekly,
        totalCount: daily.length + weekly.length,
        prefillRequest,
        prefillHabit
      };
    },

    async checkChore(
      session: SessionContext | null | undefined,
      choreId: string
    ): Promise<CompletionRecord> {
      const now = ctx.clock.now();
      const { kid, family, today } = await ctx.requireActiveKidAccess(session, now);
      const validChoreId = requireNonEmptyId(choreId, 'Chore ID', ctx.createError);

      const submitCompletion = ctx.requireStoreMethod('submitCompletion');
      let completion: CompletionRecord;
      try {
        completion = await submitCompletion({
          choreId: validChoreId,
          kidId: kid.id,
          date: today,
          submittedAt: now.toISOString()
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }

      if (ctx.onChoreChecked) {
        try {
          await ctx.onChoreChecked({ kid, completion, family, now });
        } catch (error) {
          console.error('Post-commit chore check badge evaluation failed', {
            kidId: kid.id,
            completionId: completion.id,
            code: safeErrorCode(error)
          });
        }
      }

      return completion;
    },

    async undoCompletion(
      session: SessionContext | null | undefined,
      completionId: string
    ): Promise<CompletionRecord> {
      const now = ctx.clock.now();
      const { kid } = await ctx.requireActiveKidAccess(session, now);
      const validCompletionId = requireNonEmptyId(completionId, 'Completion ID', ctx.createError);

      const undoPendingCompletion = ctx.requireStoreMethod('undoPendingCompletion');
      try {
        return await undoPendingCompletion({
          completionId: validCompletionId,
          kidId: kid.id
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async approveCompletion(
      session: SessionContext | null | undefined,
      completionId: string,
      options?: CompletionVersionExpectation
    ): Promise<ApproveCompletionServiceResult> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);
      const validCompletionId = requireNonEmptyId(completionId, 'Completion ID', ctx.createError);
      const expectation = normalizeCompletionVersionExpectation(options, ctx.createError);

      const approveCompletion = ctx.requireStoreMethod('approveCompletion');
      let result;
      try {
        result = await approveCompletion({
          completionId: validCompletionId,
          decidedBy: actor.id,
          decidedAt: now.toISOString(),
          ...expectation
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }

      if (ctx.onKidEarnedMoney) {
        try {
          await ctx.onKidEarnedMoney({ kid: result.member, kidId: result.member.id, now });
        } catch (error) {
          console.error('Post-commit completion approval badge evaluation failed', {
            kidId: result.member.id,
            completionId: result.completion.id,
            code: safeErrorCode(error)
          });
        }
      }

      return {
        completion: result.completion,
        ledgerEntry: result.ledgerEntry,
        celebration: result.celebration,
        member: ctx.toMemberView(result.member, now)
      };
    },

    async sendBackCompletion(
      session: SessionContext | null | undefined,
      completionId: string,
      reason?: string,
      options?: CompletionVersionExpectation
    ): Promise<CompletionRecord> {
      const now = ctx.clock.now();
      const { actor, family } = await ctx.requireParentAccess(session, now);
      const validCompletionId = requireNonEmptyId(completionId, 'Completion ID', ctx.createError);
      const expectation = normalizeCompletionVersionExpectation(options, ctx.createError);
      const today = toLocalDay(now, family.timezone);

      let normalizedReason: string | undefined;
      if (reason !== undefined) {
        if (typeof reason !== 'string') {
          throw ctx.createError('validation_error', 'Send-back reason must be a string.');
        }
        const trimmed = reason.trim();
        if (trimmed.length > COMPLETION_REASON_MAX_LENGTH) {
          throw ctx.createError(
            'validation_error',
            `Send-back reason must be ${COMPLETION_REASON_MAX_LENGTH} characters or fewer.`
          );
        }
        if (trimmed.length > 0) {
          normalizedReason = trimmed;
        }
      }

      const sendBackCompletion = ctx.requireStoreMethod('sendBackCompletion');
      let updated: CompletionRecord;
      try {
        updated = await sendBackCompletion({
          completionId: validCompletionId,
          decidedBy: actor.id,
          decidedAt: now.toISOString(),
          today,
          reason: normalizedReason,
          ...expectation
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }

      if (compareLocalDays(updated.date, today) < 0 && ctx.onPastDayCompletionSentBack) {
        await ctx.onPastDayCompletionSentBack({
          kidId: updated.kidId,
          date: updated.date,
          now
        });
      }

      return updated;
    },

    async approveAllCompletions(
      session: SessionContext | null | undefined,
      options: ApproveAllCompletionsOptions = {}
    ): Promise<ApproveAllCompletionsResult> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);
      const kidFilter = normalizeKidFilter(options.kidFilter);

      const approveCompletion = ctx.requireStoreMethod('approveCompletion');
      let targets: ApproveCompletionTarget[];

      if (options.targets !== undefined) {
        if (!Array.isArray(options.targets)) {
          throw ctx.createError('validation_error', 'Approval targets must be an array.');
        }
        const seen = new Set<string>();
        targets = [];
        for (const rawTarget of options.targets) {
          const completionId = requireNonEmptyId(
            rawTarget?.completionId,
            'Completion ID',
            ctx.createError
          );
          const expectedSubmittedAt = requireNonEmptyId(
            rawTarget?.expectedSubmittedAt,
            'Expected submitted timestamp',
            ctx.createError
          );
          const expectedKidId = requireNonEmptyId(
            rawTarget?.expectedKidId,
            'Expected kid ID',
            ctx.createError
          );
          if (seen.has(completionId)) {
            continue;
          }
          seen.add(completionId);
          targets.push({ completionId, expectedSubmittedAt, expectedKidId });
        }
      } else {
        const listPendingCompletions = ctx.requireStoreMethod('listPendingCompletions');
        const pending = await listPendingCompletions(
          kidFilter !== null ? { kidId: kidFilter } : {}
        );
        targets = pending.map((item) => ({
          completionId: item.id,
          expectedSubmittedAt: item.submittedAt,
          expectedKidId: item.kidId
        }));
      }

      const decidedAt = now.toISOString();
      const completionIds: string[] = [];
      const approvedKids = new Map<string, MemberRecord>();
      let totalCents = 0;

      for (const target of targets) {
        try {
          const result = await approveCompletion({
            completionId: target.completionId,
            decidedBy: actor.id,
            decidedAt,
            expectedSubmittedAt: target.expectedSubmittedAt,
            expectedKidId: target.expectedKidId
          });
          completionIds.push(result.completion.id);
          totalCents += result.completion.rewardCents;
          approvedKids.set(result.member.id, result.member);
        } catch (error) {
          if (
            error instanceof StoreError &&
            (error.code === 'completion_not_found' ||
              error.code === 'completion_not_pending' ||
              error.code === 'completion_stale' ||
              error.code === 'ledger_entry_already_exists')
          ) {
            continue;
          }
          throw mapStoreError(error, ctx.createError);
        }
      }

      if (ctx.onKidEarnedMoney) {
        for (const member of approvedKids.values()) {
          try {
            await ctx.onKidEarnedMoney({ kid: member, kidId: member.id, now });
          } catch (error) {
            console.error('Post-commit approve-all badge evaluation failed', {
              kidId: member.id,
              code: safeErrorCode(error)
            });
          }
        }
      }

      return {
        approvedCount: completionIds.length,
        totalCents,
        completionIds
      };
    },

    async createRequest(
      session: SessionContext | null | undefined,
      input: CreateKidRequestInput
    ): Promise<RequestRecord> {
      const now = ctx.clock.now();
      const { kid } = await ctx.requireActiveKidAccess(session, now);

      let validated;
      try {
        validated = validateRequestInput(input);
      } catch (error) {
        throw ctx.createError(
          'validation_error',
          error instanceof Error ? error.message : 'Invalid request input.'
        );
      }

      const createRequest = ctx.requireStoreMethod('createRequest');
      try {
        return await createRequest({
          kidId: kid.id,
          kind: validated.kind,
          name: validated.name,
          icon: validated.icon,
          amountCents: validated.amountCents,
          createdAt: now.toISOString()
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async cancelRequest(
      session: SessionContext | null | undefined,
      requestId: string
    ): Promise<RequestRecord> {
      const now = ctx.clock.now();
      const { kid } = await ctx.requireActiveKidAccess(session, now);
      const validRequestId = requireNonEmptyId(requestId, 'Request ID', ctx.createError);

      const cancelRequest = ctx.requireStoreMethod('cancelRequest');
      try {
        return await cancelRequest({
          requestId: validRequestId,
          kidId: kid.id,
          decidedAt: now.toISOString()
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async approveDidRequest(
      session: SessionContext | null | undefined,
      requestId: string,
      amountCents?: number
    ): Promise<ApproveDidRequestServiceResult> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);
      const validRequestId = requireNonEmptyId(requestId, 'Request ID', ctx.createError);

      if (amountCents !== undefined) {
        try {
          assertCents(amountCents);
        } catch (error) {
          throw ctx.createError(
            'validation_error',
            error instanceof Error ? error.message : 'Invalid amount.'
          );
        }
        if (amountCents < REQUEST_AMOUNT_MIN_CENTS || amountCents > REQUEST_AMOUNT_MAX_CENTS) {
          throw ctx.createError(
            'validation_error',
            `Approved amount must be between ${REQUEST_AMOUNT_MIN_CENTS} and ${REQUEST_AMOUNT_MAX_CENTS} cents.`
          );
        }
      }

      const approveDidRequest = ctx.requireStoreMethod('approveDidRequest');
      let result;
      try {
        result = await approveDidRequest({
          requestId: validRequestId,
          decidedBy: actor.id,
          decidedAt: now.toISOString(),
          approvedAmountCents: amountCents
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }

      if (ctx.onKidEarnedMoney) {
        try {
          await ctx.onKidEarnedMoney({ kid: result.member, kidId: result.member.id, now });
        } catch (error) {
          console.error('Post-commit request approval badge evaluation failed', {
            kidId: result.member.id,
            requestId: result.request.id,
            code: safeErrorCode(error)
          });
        }
      }

      return {
        request: result.request,
        ledgerEntry: result.ledgerEntry,
        celebration: result.celebration,
        member: ctx.toMemberView(result.member, now)
      };
    },

    async convertWantRequestToChore(
      session: SessionContext | null | undefined,
      requestId: string,
      choreInput: ChoreFormInput
    ): Promise<ConvertWantRequestToChoreResult> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);
      const validRequestId = requireNonEmptyId(requestId, 'Request ID', ctx.createError);

      const validatedChore = validateChoreOrThrow(choreInput);
      await assertActiveKidIds(validatedChore.kidIds);

      const convertWantRequestToChore = ctx.requireStoreMethod('convertWantRequestToChore');
      try {
        return await convertWantRequestToChore({
          requestId: validRequestId,
          decidedBy: actor.id,
          decidedAt: now.toISOString(),
          chore: validatedChore
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async rejectRequest(
      session: SessionContext | null | undefined,
      requestId: string
    ): Promise<RequestRecord> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);
      const validRequestId = requireNonEmptyId(requestId, 'Request ID', ctx.createError);

      const rejectRequest = ctx.requireStoreMethod('rejectRequest');
      try {
        return await rejectRequest({
          requestId: validRequestId,
          decidedBy: actor.id,
          decidedAt: now.toISOString()
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async getRequestForChorePrefill(
      session: SessionContext | null | undefined,
      requestId: string
    ): Promise<ChorePrefillRequestView | null> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);
      const validRequestId = requireNonEmptyId(requestId, 'Request ID', ctx.createError);

      const getRequest = ctx.requireStoreMethod('getRequest');
      const getMember = ctx.requireStoreMethod('getMember');

      const record = await getRequest(validRequestId);
      if (!record || record.status !== 'pending' || record.kind !== 'want') {
        return null;
      }

      const kid = await getMember(record.kidId);
      if (!kid || kid.role !== 'kid' || kid.archivedAt !== undefined) {
        return null;
      }

      return {
        id: record.id,
        kidId: kid.id,
        kidName: kid.name,
        name: record.name,
        icon: record.icon,
        amountCents: record.amountCents
      };
    },

    async getPendingApprovalsCount(
      session: SessionContext | null | undefined
    ): Promise<PendingApprovalsCount> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);

      const listPendingCompletions = ctx.requireStoreMethod('listPendingCompletions');
      const listPendingRequests = ctx.requireStoreMethod('listPendingRequests');
      const listCashouts = ctx.requireStoreMethod('listCashouts');

      const [completions, requests, cashouts] = await Promise.all([
        listPendingCompletions(),
        listPendingRequests(),
        listCashouts({ status: 'pending' })
      ]);

      return {
        total: completions.length + requests.length + cashouts.length,
        completions: completions.length,
        requests: requests.length,
        cashouts: cashouts.length
      };
    },

    async getApprovalsQueueView(
      session: SessionContext | null | undefined,
      options: ApprovalsQueueViewOptions = {}
    ): Promise<ApprovalsQueueView> {
      const now = ctx.clock.now();
      const { family } = await ctx.requireParentAccess(session, now);
      const today = toLocalDay(now, family.timezone);
      const kidFilter = normalizeKidFilter(options.kidFilter);

      const listMembers = ctx.requireStoreMethod('listMembers');
      const listChores = ctx.requireStoreMethod('listChores');
      const listPendingCompletions = ctx.requireStoreMethod('listPendingCompletions');
      const listPendingRequests = ctx.requireStoreMethod('listPendingRequests');
      const listCashouts = ctx.requireStoreMethod('listCashouts');

      const [allMembers, allChores, allPendingCompletions, allPendingRequests, allPendingCashouts] =
        await Promise.all([
          listMembers({ includeArchived: true }),
          listChores({ includeArchived: true }),
          listPendingCompletions(),
          listPendingRequests(),
          listCashouts({ status: 'pending' })
        ]);

      const kids = allMembers
        .filter((member) => member.role === 'kid' && member.archivedAt === undefined)
        .map(toKidSummary)
        .sort((a, b) => a.name.localeCompare(b.name, 'en-US'));
      const memberById = new Map<string, MemberRecord>(
        allMembers.map((member) => [member.id, member])
      );
      const choreById = new Map<string, ChoreRecord>(allChores.map((chore) => [chore.id, chore]));

      const filteredCompletions =
        kidFilter !== null
          ? allPendingCompletions.filter((item) => item.kidId === kidFilter)
          : allPendingCompletions;
      const filteredRequests =
        kidFilter !== null
          ? allPendingRequests.filter((item) => item.kidId === kidFilter)
          : allPendingRequests;
      const filteredCashouts = (
        kidFilter !== null
          ? allPendingCashouts.filter((item) => item.kidId === kidFilter)
          : allPendingCashouts
      )
        .slice()
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

      let filteredCompletionsTotalCents = 0;
      const completions: ApprovalCompletionItemView[] = filteredCompletions.map((comp) => {
        const kid = memberById.get(comp.kidId);
        const chore = choreById.get(comp.choreId);
        filteredCompletionsTotalCents += comp.rewardCents;
        return {
          id: comp.id,
          choreId: comp.choreId,
          choreName: chore?.name ?? 'Chore',
          choreIcon: chore?.icon ?? 'sparkles',
          kidId: comp.kidId,
          kidName: kid?.name ?? 'Kid',
          kidAvatar: kid?.avatar ?? '?',
          kidColor: kid?.color ?? 'ocean',
          date: comp.date,
          mode: comp.mode,
          rewardCents: comp.rewardCents,
          submittedAt: comp.submittedAt
        };
      });

      const requests: ApprovalRequestItemView[] = filteredRequests.map((req) => {
        const kid = memberById.get(req.kidId);
        return {
          id: req.id,
          kidId: req.kidId,
          kidName: kid?.name ?? 'Kid',
          kidAvatar: kid?.avatar ?? '?',
          kidColor: kid?.color ?? 'ocean',
          kind: req.kind,
          name: req.name,
          icon: req.icon,
          amountCents: req.amountCents,
          createdAt: req.createdAt
        };
      });

      const cashouts: ApprovalCashoutItemView[] = filteredCashouts.map((co) => {
        const kid = memberById.get(co.kidId);
        return {
          id: co.id,
          kidId: co.kidId,
          kidName: kid?.name ?? 'Kid',
          kidAvatar: kid?.avatar ?? '?',
          kidColor: kid?.color ?? 'ocean',
          amountCents: co.amountCents,
          vaultShareCents: co.vaultShareCents,
          kidCashCents: Math.max(0, co.amountCents - co.vaultShareCents),
          createdAt: co.createdAt
        };
      });

      return {
        today,
        kidFilter,
        kids,
        completions,
        requests,
        cashouts,
        filteredCount: completions.length + requests.length + cashouts.length,
        filteredCompletionsTotalCents,
        totalPendingCount:
          allPendingCompletions.length + allPendingRequests.length + allPendingCashouts.length
      };
    },

    async setCelebrationsEnabled(
      session: SessionContext | null | undefined,
      memberId: string,
      enabled: boolean
    ): Promise<MemberView> {
      const now = ctx.clock.now();
      const validMemberId = requireNonEmptyId(memberId, 'Member ID', ctx.createError);
      if (typeof enabled !== 'boolean') {
        throw ctx.createError('validation_error', 'Celebrations enabled flag must be a boolean.');
      }

      const parentAccess = await ctx.tryParentAccess(session, now);
      if (parentAccess === null) {
        const kidAccess = await ctx.requireActiveKidAccess(session, now);
        if (kidAccess.kid.id !== validMemberId) {
          throw ctx.createError(
            'forbidden',
            'Kids can only change their own celebrations setting.'
          );
        }
      }

      const getMember = ctx.requireStoreMethod('getMember');
      const target = await getMember(validMemberId);
      if (!target) {
        throw ctx.createError('not_found', `Member "${validMemberId}" does not exist.`);
      }
      if (target.role !== 'kid') {
        throw ctx.createError('validation_error', 'Celebrations can only be configured for a kid.');
      }
      if (target.archivedAt !== undefined) {
        throw ctx.createError('conflict', 'Cannot update celebrations for an archived kid.');
      }

      const updateMember = ctx.requireStoreMethod('updateMember');
      try {
        const updated = await updateMember(validMemberId, { celebrationsOn: enabled });
        return ctx.toMemberView(updated, now);
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async markCelebrationsSeen(
      session: SessionContext | null | undefined,
      celebrationIds: readonly string[]
    ): Promise<MarkCelebrationsSeenResult> {
      const now = ctx.clock.now();
      const { kid } = await ctx.requireActiveKidAccess(session, now);
      if (!Array.isArray(celebrationIds)) {
        throw ctx.createError('validation_error', 'celebrationIds must be an array.');
      }

      const markCelebrationsSeen = ctx.requireStoreMethod('markCelebrationsSeen');
      try {
        const markedCount = await markCelebrationsSeen(kid.id, celebrationIds, now.toISOString());
        return { markedCount };
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async getKidHomeView(session: SessionContext | null | undefined): Promise<KidHomeView> {
      const now = ctx.clock.now();
      const { kid, family, today } = await ctx.requireActiveKidAccess(session, now);

      const listChores = ctx.requireStoreMethod('listChores');
      const listCompletionsForDate = ctx.requireStoreMethod('listCompletionsForDate');
      const listRequestsForKid = ctx.requireStoreMethod('listRequestsForKid');
      const listLedgerEntries = ctx.requireStoreMethod('listLedgerEntries');
      const listGoals = ctx.requireStoreMethod('listGoals');
      const listHabits = kid.habitIds.length > 0 ? ctx.requireStoreMethod('listHabits') : null;
      const listHabitChecksForKidInRange =
        kid.habitIds.length > 0 ? ctx.requireStoreMethod('listHabitChecksForKidInRange') : null;
      const listUnseenCelebrationsForKid = kid.celebrationsOn
        ? ctx.requireStoreMethod('listUnseenCelebrationsForKid')
        : null;

      const [
        allChores,
        todayCompletions,
        pendingRequestRecords,
        ledgerEntries,
        activeGoals,
        allHabits,
        todayHabitChecks,
        unseenCelebrations
      ] = await Promise.all([
        listChores({ includeArchived: true }),
        listCompletionsForDate(today),
        listRequestsForKid(kid.id, { status: 'pending' }),
        listLedgerEntries({ kidId: kid.id }),
        listGoals({ kidId: kid.id, includeArchived: false }),
        listHabits ? listHabits() : Promise.resolve([]),
        listHabitChecksForKidInRange
          ? listHabitChecksForKidInRange(kid.id, today, today)
          : Promise.resolve([]),
        listUnseenCelebrationsForKid
          ? listUnseenCelebrationsForKid(kid.id)
          : Promise.resolve([] as CelebrationRecord[])
      ]);

      const completionById = new Map<string, CompletionRecord>(
        todayCompletions.map((comp) => [comp.id, comp])
      );

      // Only look up sibling member docs if a race chore was claimed by another kid today.
      const siblingIdsToResolve = new Set<string>();
      for (const chore of allChores) {
        const effective = resolveChoreAssignmentForDay(chore, today);
        if (effective.mode !== 'race' || !effective.kidIds.includes(kid.id)) {
          continue;
        }
        const raceCompletionId = makeCompletionId({
          choreId: chore.id,
          mode: 'race',
          kidId: kid.id,
          date: today
        });
        const comp = completionById.get(raceCompletionId);
        if (
          comp &&
          comp.kidId !== kid.id &&
          (comp.status === 'pending' || comp.status === 'approved')
        ) {
          siblingIdsToResolve.add(comp.kidId);
        }
      }

      const siblingNameById = new Map<string, string>();
      if (siblingIdsToResolve.size > 0) {
        const getMember = ctx.requireStoreMethod('getMember');
        const siblingIds = Array.from(siblingIdsToResolve);
        const siblingDocs = await Promise.all(siblingIds.map((id) => getMember(id)));
        for (let i = 0; i < siblingIds.length; i++) {
          const sibling = siblingDocs[i];
          if (sibling) {
            siblingNameById.set(siblingIds[i], sibling.name);
          }
        }
      }

      const resolveKidName = (id: string) => siblingNameById.get(id) ?? 'Sibling';

      const choreItems: KidHomeChoreItemView[] = [];
      let dueCount = 0;
      let doneCount = 0;

      for (const chore of allChores) {
        const effective = resolveChoreAssignmentForDay(chore, today);
        const expectedId = makeCompletionId({
          choreId: chore.id,
          mode: effective.mode,
          kidId: kid.id,
          date: today
        });
        const matchingCompletion = completionById.get(expectedId) ?? null;
        const state = computeKidChoreDayState(
          chore,
          kid.id,
          today,
          matchingCompletion,
          resolveKidName
        );
        if (!state) {
          continue;
        }

        if (state.countsAsDue) {
          dueCount += 1;
        }
        if (state.status === 'pending' || state.status === 'approved') {
          doneCount += 1;
        }

        switch (state.status) {
          case 'due':
            choreItems.push({
              choreId: chore.id,
              completionId: state.completionId,
              name: chore.name,
              icon: chore.icon,
              mode: effective.mode,
              rewardCents: chore.rewardCents,
              status: 'due',
              countsAsDue: true,
              canSubmit: true,
              canUndo: false
            });
            break;
          case 'pending':
            choreItems.push({
              choreId: chore.id,
              completionId: state.completionId,
              name: chore.name,
              icon: chore.icon,
              mode: effective.mode,
              rewardCents: state.rewardCents,
              status: 'pending',
              countsAsDue: true,
              canSubmit: false,
              canUndo: true,
              submittedAt: state.submittedAt
            });
            break;
          case 'approved': {
            const item: KidHomeChoreItemView = {
              choreId: chore.id,
              completionId: state.completionId,
              name: chore.name,
              icon: chore.icon,
              mode: effective.mode,
              rewardCents: state.rewardCents,
              status: 'approved',
              countsAsDue: true,
              canSubmit: false,
              canUndo: false,
              submittedAt: state.submittedAt
            };
            if (state.decidedAt !== undefined) item.decidedAt = state.decidedAt;
            choreItems.push(item);
            break;
          }
          case 'sent_back': {
            const item: KidHomeChoreItemView = {
              choreId: chore.id,
              completionId: state.completionId,
              name: chore.name,
              icon: chore.icon,
              mode: effective.mode,
              rewardCents: chore.rewardCents,
              status: 'sent_back',
              countsAsDue: true,
              canSubmit: true,
              canUndo: false,
              submittedAt: state.submittedAt
            };
            if (state.decidedAt !== undefined) item.decidedAt = state.decidedAt;
            if (state.reason !== undefined) item.reason = state.reason;
            choreItems.push(item);
            break;
          }
          case 'taken_by_sibling':
            choreItems.push({
              choreId: chore.id,
              completionId: state.completionId,
              name: chore.name,
              icon: chore.icon,
              mode: effective.mode,
              rewardCents: chore.rewardCents,
              status: 'taken_by_sibling',
              countsAsDue: false,
              canSubmit: false,
              canUndo: false,
              takenByKidId: state.takenByKidId,
              takenByName: state.takenByKidName,
              siblingStatus: state.siblingStatus
            });
            break;
          default:
            assertNever(state);
        }
      }

      choreItems.sort(
        (a, b) =>
          choreStatusSortOrder(a.status) - choreStatusSortOrder(b.status) ||
          a.name.localeCompare(b.name, 'en-US') ||
          a.choreId.localeCompare(b.choreId)
      );

      let goalsCents = 0;
      for (const goal of activeGoals) {
        goalsCents += goal.balanceCents;
      }
      const balanceCents = computeKidTotalBalanceCents(
        kid.spendableCents,
        kid.vaultCents,
        activeGoals.map((goal) => goal.balanceCents)
      );

      let todayEarnedCents = 0;
      for (const entry of ledgerEntries) {
        if (!isEarningLedgerEntry(entry)) {
          continue;
        }
        const entryDay = toLocalDay(new Date(entry.at), family.timezone);
        if (entryDay === today) {
          todayEarnedCents += entry.amountCents;
        }
      }

      const habitById = new Map(
        allHabits
          .filter((habit) => habit.archivedAt === undefined)
          .map((habit) => [habit.id, habit])
      );
      const checkedHabitIds = new Set(todayHabitChecks.map((check) => check.habitId));
      const habits: KidHomeHabitItemView[] = [];
      for (const habitId of kid.habitIds) {
        const habit = habitById.get(habitId);
        if (habit) {
          const checked = checkedHabitIds.has(habit.id);
          dueCount += 1;
          if (checked) {
            doneCount += 1;
          }
          habits.push({
            id: habit.id,
            name: habit.name,
            icon: habit.icon,
            checked
          });
        }
      }

      const pendingRequests: KidHomeRequestItemView[] = pendingRequestRecords.map((req) => ({
        id: req.id,
        kind: req.kind,
        name: req.name,
        icon: req.icon,
        amountCents: req.amountCents,
        createdAt: req.createdAt
      }));

      return {
        today,
        timezone: family.timezone,
        kid: toKidSummary(kid),
        balanceTile: {
          balanceCents,
          spendableCents: kid.spendableCents,
          vaultCents: kid.vaultCents,
          goalsCents,
          todayEarnedCents
        },
        todayTile: {
          doneCount,
          dueCount,
          streak: kid.streak.current,
          bestStreak: kid.streak.best
        },
        beltTile: buildBeltTile(kid.belt, kid.perfectDays, family.beltLadder),
        goalTile: {
          nearestGoal: selectNearestGoal(activeGoals)
        },
        habits,
        chores: choreItems,
        pendingRequests,
        unseenCelebrations,
        celebrationsOn: kid.celebrationsOn
      };
    },

    async reconcileFamilyLedgers(): Promise<LedgerReconciliationResult> {
      const listMembers = ctx.requireStoreMethod('listMembers');
      const listGoals = ctx.requireStoreMethod('listGoals');
      const listLedgerEntries = ctx.requireStoreMethod('listLedgerEntries');

      const [members, goals, entries] = await Promise.all([
        listMembers({ includeArchived: true }),
        listGoals({ includeArchived: true }),
        listLedgerEntries()
      ]);

      return reconcileLedgersDomain({
        entries,
        members,
        goals
      });
    }
  };
}
