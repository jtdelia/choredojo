import {
  mapStoreError,
  type ActiveKidAccessContext,
  type ParentAccessContext
} from './core-loop-service';
import { safeErrorCode } from './http-errors';
import {
  ADJUSTMENT_NOTE_MAX_LENGTH,
  validateGoalName,
  validateGoalTargetCents,
  type Clock
} from './domain';
import type {
  FamilyServiceErrorCode,
  FamilyServiceStore,
  MemberView,
  SessionContext
} from './family-service';
import {
  StoreError,
  type FamilyStore,
  type GoalRecord,
  type LedgerEntryRecord,
  type MemberRecord,
  type SessionRecord
} from './store';

export interface CreateKidGoalInput {
  name: string;
  targetCents: number;
}

export interface UpdateKidGoalInput {
  goalId: string;
  name?: string;
  targetCents?: number;
}

export interface DepositToKidGoalInput {
  goalId: string;
  amountCents: number;
  depositId?: string;
}

export interface DepositToKidGoalResult {
  goal: GoalRecord;
  depositedCents: number;
  spendableCents: number;
  availableBeforeCents: number;
  availableAfterCents: number;
  remainingBeforeCents: number;
  spendableLedgerEntry: LedgerEntryRecord;
  goalLedgerEntry: LedgerEntryRecord;
}

export interface ListKidGoalsForParentOptions {
  includeArchived?: boolean;
}

export interface ParentUpdateGoalTargetInput {
  goalId: string;
  targetCents: number;
  name?: string;
}

export interface MoveGoalMoneyToGoalInput {
  sourceGoalId: string;
  targetGoalId: string;
  amountCents: number;
  note?: string;
  transferId?: string;
}

export interface MoveGoalMoneyToGoalResult {
  sourceGoal: GoalRecord;
  targetGoal: GoalRecord;
  sourceLedgerEntry: LedgerEntryRecord;
  targetLedgerEntry: LedgerEntryRecord;
}

export interface MoveGoalMoneyToVaultInput {
  goalId: string;
  amountCents: number;
  note?: string;
  transferId?: string;
}

export interface MoveGoalMoneyToVaultResult {
  goal: GoalRecord;
  member: MemberView;
  goalLedgerEntry: LedgerEntryRecord;
  vaultLedgerEntry: LedgerEntryRecord;
}

export interface PayoutGoalInput {
  goalId: string;
  archiveAfter?: boolean;
  note?: string;
  payoutId?: string;
}

export interface PayoutGoalResult {
  goal: GoalRecord;
  paidOutCents: number;
  ledgerEntry: LedgerEntryRecord;
}

export type ParentOnlyGoalAction = 'withdraw' | 'move_out' | 'archive' | 'payout';

export interface GoalsRuntimeContext {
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
  toMemberView: (record: MemberRecord, now: Date) => MemberView;
  onKidGoalBalanceChanged?: (event: {
    kid?: MemberRecord;
    kidId: string;
    now: Date;
  }) => Promise<void>;
}

export interface GoalsServiceMethods {
  createKidGoal(
    session: SessionContext | null | undefined,
    input: CreateKidGoalInput
  ): Promise<GoalRecord>;
  updateKidGoal(
    session: SessionContext | null | undefined,
    input: UpdateKidGoalInput
  ): Promise<GoalRecord>;
  depositToKidGoal(
    session: SessionContext | null | undefined,
    input: DepositToKidGoalInput
  ): Promise<DepositToKidGoalResult>;
  rejectKidParentOnlyGoalAction(
    session: SessionContext | null | undefined,
    action: ParentOnlyGoalAction
  ): Promise<never>;
  listKidGoalsForParent(
    session: SessionContext | null | undefined,
    kidId: string,
    options?: ListKidGoalsForParentOptions
  ): Promise<GoalRecord[]>;
  parentUpdateGoalTarget(
    session: SessionContext | null | undefined,
    input: ParentUpdateGoalTargetInput
  ): Promise<GoalRecord>;
  moveGoalMoneyToGoal(
    session: SessionContext | null | undefined,
    input: MoveGoalMoneyToGoalInput
  ): Promise<MoveGoalMoneyToGoalResult>;
  moveGoalMoneyToVault(
    session: SessionContext | null | undefined,
    input: MoveGoalMoneyToVaultInput
  ): Promise<MoveGoalMoneyToVaultResult>;
  payoutGoal(
    session: SessionContext | null | undefined,
    input: PayoutGoalInput
  ): Promise<PayoutGoalResult>;
  archiveGoal(session: SessionContext | null | undefined, goalId: string): Promise<GoalRecord>;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected goal action variant: ${String(value)}`);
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

function normalizeOptionalIdempotencyKey(
  value: string | undefined,
  label: string,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length === 0 || trimmed.includes('/')) {
    throw createError('validation_error', `Invalid ${label} idempotency key.`);
  }
  return trimmed;
}

function normalizeOptionalNote(
  value: string | undefined,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw createError('validation_error', 'Note must be text.');
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (trimmed.length > ADJUSTMENT_NOTE_MAX_LENGTH) {
    throw createError(
      'validation_error',
      `Note must be ${ADJUSTMENT_NOTE_MAX_LENGTH} characters or fewer.`
    );
  }
  return trimmed;
}

function requirePositiveCents(
  value: number,
  label: string,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw createError('validation_error', `${label} must be at least $0.01.`);
  }
  return value;
}

function mapParentGoalStoreError(
  error: unknown,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): Error {
  if (error instanceof StoreError && error.code === 'member_archived') {
    return createError('conflict', error.message);
  }
  return mapStoreError(error, createError);
}

function parentOnlyGoalMessage(action: ParentOnlyGoalAction): string {
  switch (action) {
    case 'withdraw':
      return 'Only a parent can withdraw money from a goal.';
    case 'move_out':
      return 'Only a parent can move money out of a goal.';
    case 'archive':
      return 'Only a parent can archive a goal.';
    case 'payout':
      return 'Only a parent can pay out a goal.';
    default:
      return assertNever(action);
  }
}

export function createGoalsMethods(ctx: GoalsRuntimeContext): GoalsServiceMethods {
  return {
    async createKidGoal(
      session: SessionContext | null | undefined,
      input: CreateKidGoalInput
    ): Promise<GoalRecord> {
      const now = ctx.clock.now();
      const { kid } = await ctx.requireActiveKidAccess(session, now);

      let name: string;
      let targetCents: number;
      try {
        name = validateGoalName(input.name);
        targetCents = validateGoalTargetCents(input.targetCents);
      } catch (error) {
        throw ctx.createError(
          'validation_error',
          error instanceof Error ? error.message : 'Invalid goal details.'
        );
      }

      const createGoal = ctx.requireStoreMethod('createGoal');
      try {
        return await createGoal({
          kidId: kid.id,
          name,
          targetCents
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async updateKidGoal(
      session: SessionContext | null | undefined,
      input: UpdateKidGoalInput
    ): Promise<GoalRecord> {
      const now = ctx.clock.now();
      const { kid } = await ctx.requireActiveKidAccess(session, now);

      // Guard against runtime attempts to archive a Goal through a Kid update call.
      const rawInput = input as unknown as Record<string, unknown>;
      if (rawInput.archivedAt !== undefined || rawInput.archive !== undefined) {
        throw ctx.createError('forbidden', parentOnlyGoalMessage('archive'));
      }

      const goalId = requireNonEmptyId(input.goalId, 'Goal ID', ctx.createError);
      if (input.name === undefined && input.targetCents === undefined) {
        throw ctx.createError(
          'validation_error',
          'Provide a new name or target amount to update this goal.'
        );
      }

      let name: string | undefined;
      let targetCents: number | undefined;
      try {
        if (input.name !== undefined) {
          name = validateGoalName(input.name);
        }
        if (input.targetCents !== undefined) {
          targetCents = validateGoalTargetCents(input.targetCents);
        }
      } catch (error) {
        throw ctx.createError(
          'validation_error',
          error instanceof Error ? error.message : 'Invalid goal update.'
        );
      }

      const updateGoal = ctx.requireStoreMethod('updateGoal');
      try {
        return await updateGoal({
          goalId,
          kidId: kid.id,
          name,
          targetCents,
          allowTargetBelowBalance: false
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async depositToKidGoal(
      session: SessionContext | null | undefined,
      input: DepositToKidGoalInput
    ): Promise<DepositToKidGoalResult> {
      const now = ctx.clock.now();
      const { kid } = await ctx.requireActiveKidAccess(session, now);

      const goalId = requireNonEmptyId(input.goalId, 'Goal ID', ctx.createError);

      if (typeof input.amountCents !== 'number' || !Number.isSafeInteger(input.amountCents)) {
        throw ctx.createError(
          'validation_error',
          'Deposit amount must be a whole number of cents.'
        );
      }
      if (input.amountCents < 0) {
        throw ctx.createError('forbidden', parentOnlyGoalMessage('withdraw'));
      }
      if (input.amountCents === 0) {
        throw ctx.createError('validation_error', 'Deposit amount must be at least $0.01.');
      }

      let normalizedDepositId: string | undefined;
      if (input.depositId !== undefined) {
        const trimmed = typeof input.depositId === 'string' ? input.depositId.trim() : '';
        if (trimmed.length === 0 || trimmed.includes('/')) {
          throw ctx.createError('validation_error', 'Invalid deposit idempotency key.');
        }
        normalizedDepositId = trimmed;
      }

      const depositToGoal = ctx.requireStoreMethod('depositToGoal');
      let result;
      try {
        result = await depositToGoal({
          goalId,
          kidId: kid.id,
          amountCents: input.amountCents,
          at: now.toISOString(),
          by: kid.id,
          depositId: normalizedDepositId
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }

      if (ctx.onKidGoalBalanceChanged) {
        try {
          await ctx.onKidGoalBalanceChanged({ kid: result.member, kidId: kid.id, now });
        } catch (error) {
          console.error('Post-commit goal deposit badge evaluation failed', {
            kidId: kid.id,
            code: safeErrorCode(error)
          });
        }
      }

      return {
        goal: result.goal,
        depositedCents: result.depositedCents,
        spendableCents: result.member.spendableCents,
        availableBeforeCents: result.availableBeforeCents,
        availableAfterCents: result.availableBeforeCents - result.depositedCents,
        remainingBeforeCents: result.remainingBeforeCents,
        spendableLedgerEntry: result.spendableLedgerEntry,
        goalLedgerEntry: result.goalLedgerEntry
      };
    },

    async rejectKidParentOnlyGoalAction(
      session: SessionContext | null | undefined,
      action: ParentOnlyGoalAction
    ): Promise<never> {
      const now = ctx.clock.now();
      await ctx.requireLiveSession(session, now);
      throw ctx.createError('forbidden', parentOnlyGoalMessage(action));
    },

    async listKidGoalsForParent(
      session: SessionContext | null | undefined,
      kidId: string,
      options: ListKidGoalsForParentOptions = {}
    ): Promise<GoalRecord[]> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);

      const trimmedKidId = requireNonEmptyId(kidId, 'Kid ID', ctx.createError);
      const getMember = ctx.requireStoreMethod('getMember');
      const member = await getMember(trimmedKidId);
      if (!member) {
        throw ctx.createError('not_found', `Kid "${trimmedKidId}" does not exist.`);
      }
      if (member.role !== 'kid') {
        throw ctx.createError('validation_error', `Member "${trimmedKidId}" is not a kid.`);
      }
      if (member.archivedAt !== undefined) {
        throw ctx.createError('conflict', `Kid "${member.name}" is archived.`);
      }

      const listGoals = ctx.requireStoreMethod('listGoals');
      const goals = await listGoals({
        kidId: trimmedKidId,
        includeArchived: options.includeArchived ?? false
      });
      return goals.sort(
        (a, b) => a.name.localeCompare(b.name, 'en-US') || a.id.localeCompare(b.id)
      );
    },

    async parentUpdateGoalTarget(
      session: SessionContext | null | undefined,
      input: ParentUpdateGoalTargetInput
    ): Promise<GoalRecord> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);

      const goalId = requireNonEmptyId(input.goalId, 'Goal ID', ctx.createError);
      let targetCents: number;
      let name: string | undefined;
      try {
        targetCents = validateGoalTargetCents(input.targetCents);
        if (input.name !== undefined) {
          name = validateGoalName(input.name);
        }
      } catch (error) {
        throw ctx.createError(
          'validation_error',
          error instanceof Error ? error.message : 'Invalid goal target.'
        );
      }

      const updateGoal = ctx.requireStoreMethod('updateGoal');
      try {
        return await updateGoal({
          goalId,
          name,
          targetCents,
          allowTargetBelowBalance: true
        });
      } catch (error) {
        throw mapParentGoalStoreError(error, ctx.createError);
      }
    },

    async moveGoalMoneyToGoal(
      session: SessionContext | null | undefined,
      input: MoveGoalMoneyToGoalInput
    ): Promise<MoveGoalMoneyToGoalResult> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);

      const sourceGoalId = requireNonEmptyId(input.sourceGoalId, 'Source goal ID', ctx.createError);
      const targetGoalId = requireNonEmptyId(input.targetGoalId, 'Target goal ID', ctx.createError);
      if (sourceGoalId === targetGoalId) {
        throw ctx.createError('validation_error', 'Choose a different goal to move money into.');
      }
      const amountCents = requirePositiveCents(
        input.amountCents,
        'Transfer amount',
        ctx.createError
      );
      const note = normalizeOptionalNote(input.note, ctx.createError);
      const transferId = normalizeOptionalIdempotencyKey(
        input.transferId,
        'transfer',
        ctx.createError
      );

      const moveGoalMoneyToGoal = ctx.requireStoreMethod('moveGoalMoneyToGoal');
      let result: MoveGoalMoneyToGoalResult;
      try {
        result = await moveGoalMoneyToGoal({
          sourceGoalId,
          targetGoalId,
          amountCents,
          by: actor.id,
          at: now.toISOString(),
          transferId,
          note
        });
      } catch (error) {
        throw mapParentGoalStoreError(error, ctx.createError);
      }

      if (ctx.onKidGoalBalanceChanged) {
        try {
          await ctx.onKidGoalBalanceChanged({ kidId: result.targetGoal.kidId, now });
        } catch (error) {
          console.error('Post-commit goal transfer badge evaluation failed', {
            kidId: result.targetGoal.kidId,
            code: safeErrorCode(error)
          });
        }
      }

      return result;
    },

    async moveGoalMoneyToVault(
      session: SessionContext | null | undefined,
      input: MoveGoalMoneyToVaultInput
    ): Promise<MoveGoalMoneyToVaultResult> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);

      const goalId = requireNonEmptyId(input.goalId, 'Goal ID', ctx.createError);
      const amountCents = requirePositiveCents(
        input.amountCents,
        'Transfer amount',
        ctx.createError
      );
      const note = normalizeOptionalNote(input.note, ctx.createError);
      const transferId = normalizeOptionalIdempotencyKey(
        input.transferId,
        'transfer',
        ctx.createError
      );

      const moveGoalMoneyToVault = ctx.requireStoreMethod('moveGoalMoneyToVault');
      try {
        const result = await moveGoalMoneyToVault({
          goalId,
          amountCents,
          by: actor.id,
          at: now.toISOString(),
          transferId,
          note
        });
        return {
          goal: result.goal,
          member: ctx.toMemberView(result.member, now),
          goalLedgerEntry: result.goalLedgerEntry,
          vaultLedgerEntry: result.vaultLedgerEntry
        };
      } catch (error) {
        throw mapParentGoalStoreError(error, ctx.createError);
      }
    },

    async payoutGoal(
      session: SessionContext | null | undefined,
      input: PayoutGoalInput
    ): Promise<PayoutGoalResult> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);

      const goalId = requireNonEmptyId(input.goalId, 'Goal ID', ctx.createError);
      const note = normalizeOptionalNote(input.note, ctx.createError);
      const payoutId = normalizeOptionalIdempotencyKey(input.payoutId, 'payout', ctx.createError);

      const payoutGoal = ctx.requireStoreMethod('payoutGoal');
      try {
        return await payoutGoal({
          goalId,
          archiveAfter: Boolean(input.archiveAfter),
          by: actor.id,
          at: now.toISOString(),
          payoutId,
          note
        });
      } catch (error) {
        throw mapParentGoalStoreError(error, ctx.createError);
      }
    },

    async archiveGoal(
      session: SessionContext | null | undefined,
      goalId: string
    ): Promise<GoalRecord> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);

      const trimmedGoalId = requireNonEmptyId(goalId, 'Goal ID', ctx.createError);
      const archiveGoal = ctx.requireStoreMethod('archiveGoal');
      try {
        return await archiveGoal({
          goalId: trimmedGoalId,
          by: actor.id,
          archivedAt: now.toISOString()
        });
      } catch (error) {
        throw mapParentGoalStoreError(error, ctx.createError);
      }
    }
  };
}
