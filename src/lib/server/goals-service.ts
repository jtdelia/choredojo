import { mapStoreError, type ActiveKidAccessContext } from './core-loop-service';
import { validateGoalName, validateGoalTargetCents, type Clock } from './domain';
import type { FamilyServiceErrorCode, FamilyServiceStore, SessionContext } from './family-service';
import type { FamilyStore, GoalRecord, LedgerEntryRecord, SessionRecord } from './store';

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
  requireActiveKidAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ActiveKidAccessContext>;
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
      try {
        const result = await depositToGoal({
          goalId,
          kidId: kid.id,
          amountCents: input.amountCents,
          at: now.toISOString(),
          by: kid.id,
          depositId: normalizedDepositId
        });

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
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async rejectKidParentOnlyGoalAction(
      session: SessionContext | null | undefined,
      action: ParentOnlyGoalAction
    ): Promise<never> {
      const now = ctx.clock.now();
      await ctx.requireLiveSession(session, now);
      throw ctx.createError('forbidden', parentOnlyGoalMessage(action));
    }
  };
}
