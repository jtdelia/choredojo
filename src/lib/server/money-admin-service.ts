import {
  validateKidMoneyRulesInput,
  validateManualAdjustmentInput,
  validateVaultActionInput,
  type Clock,
  type KidMoneyRulesInput,
  type ManualAdjustmentInput,
  type VaultActionInput
} from './domain';
import { mapStoreError, type ParentAccessContext } from './core-loop-service';
import type {
  FamilyServiceErrorCode,
  FamilyServiceStore,
  MemberView,
  SessionContext
} from './family-service';
import { StoreError, type FamilyStore, type LedgerEntryRecord, type MemberRecord } from './store';

export interface VaultActionCommandInput extends VaultActionInput {
  operationId?: string;
}

export interface ManualAdjustmentCommandInput extends ManualAdjustmentInput {
  operationId?: string;
}

export interface ReleaseVaultServiceResult {
  member: MemberView;
  vaultOutEntry: LedgerEntryRecord;
  spendableInEntry: LedgerEntryRecord;
}

export interface PayoutVaultServiceResult {
  member: MemberView;
  ledgerEntry: LedgerEntryRecord;
}

export interface ManualAdjustmentServiceResult {
  member: MemberView;
  ledgerEntry: LedgerEntryRecord;
}

export interface MoneyAdminRuntimeContext {
  store: FamilyServiceStore;
  clock: Clock;
  createError: (code: FamilyServiceErrorCode, message: string) => Error;
  requireStoreMethod: <K extends keyof FamilyStore>(method: K) => FamilyStore[K];
  requireParentAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ParentAccessContext>;
  toMemberView: (record: MemberRecord, now: Date) => MemberView;
}

export interface MoneyAdminServiceMethods {
  updateKidMoneyRules(
    session: SessionContext | null | undefined,
    kidId: string,
    input: KidMoneyRulesInput
  ): Promise<MemberView>;
  releaseVaultToSpendable(
    session: SessionContext | null | undefined,
    kidId: string,
    input: VaultActionCommandInput
  ): Promise<ReleaseVaultServiceResult>;
  payoutVault(
    session: SessionContext | null | undefined,
    kidId: string,
    input: VaultActionCommandInput
  ): Promise<PayoutVaultServiceResult>;
  applyManualAdjustment(
    session: SessionContext | null | undefined,
    kidId: string,
    input: ManualAdjustmentCommandInput
  ): Promise<ManualAdjustmentServiceResult>;
}

function requireKidId(
  kidId: string,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): string {
  const trimmed = typeof kidId === 'string' ? kidId.trim() : '';
  if (trimmed.length === 0) {
    throw createError('validation_error', 'Kid ID is required.');
  }
  return trimmed;
}

function normalizeOptionalOperationId(
  value: string | undefined,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length === 0 || trimmed.includes('/')) {
    throw createError('validation_error', 'Invalid operation idempotency key.');
  }
  return trimmed;
}

function mapMoneyAdminStoreError(
  error: unknown,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): Error {
  if (error instanceof StoreError && error.code === 'member_archived') {
    return createError('conflict', error.message);
  }
  return mapStoreError(error, createError);
}

export function createMoneyAdminMethods(ctx: MoneyAdminRuntimeContext): MoneyAdminServiceMethods {
  return {
    async updateKidMoneyRules(
      session: SessionContext | null | undefined,
      kidId: string,
      input: KidMoneyRulesInput
    ): Promise<MemberView> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);
      const trimmedKidId = requireKidId(kidId, ctx.createError);

      let validated;
      try {
        validated = validateKidMoneyRulesInput(input);
      } catch (error) {
        throw ctx.createError(
          'validation_error',
          error instanceof Error ? error.message : 'Invalid money rules.'
        );
      }

      const updateKidMoneyRules = ctx.requireStoreMethod('updateKidMoneyRules');
      try {
        const updated = await updateKidMoneyRules({
          kidId: trimmedKidId,
          vaultPct: validated.vaultPct,
          minCashoutCents: validated.minCashoutCents,
          allowNegative: validated.allowNegative
        });
        return ctx.toMemberView(updated, now);
      } catch (error) {
        throw mapMoneyAdminStoreError(error, ctx.createError);
      }
    },

    async releaseVaultToSpendable(
      session: SessionContext | null | undefined,
      kidId: string,
      input: VaultActionCommandInput
    ): Promise<ReleaseVaultServiceResult> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);
      const trimmedKidId = requireKidId(kidId, ctx.createError);

      let validated;
      try {
        validated = validateVaultActionInput({
          amountCents: input?.amountCents,
          note: input?.note
        });
      } catch (error) {
        throw ctx.createError(
          'validation_error',
          error instanceof Error ? error.message : 'Invalid Vault release amount.'
        );
      }

      const operationId = normalizeOptionalOperationId(input.operationId, ctx.createError);
      const releaseVaultToSpendable = ctx.requireStoreMethod('releaseVaultToSpendable');
      try {
        const result = await releaseVaultToSpendable({
          kidId: trimmedKidId,
          amountCents: validated.amountCents,
          note: validated.note,
          by: actor.id,
          at: now.toISOString(),
          operationId
        });
        return {
          member: ctx.toMemberView(result.member, now),
          vaultOutEntry: result.vaultOutEntry,
          spendableInEntry: result.spendableInEntry
        };
      } catch (error) {
        throw mapMoneyAdminStoreError(error, ctx.createError);
      }
    },

    async payoutVault(
      session: SessionContext | null | undefined,
      kidId: string,
      input: VaultActionCommandInput
    ): Promise<PayoutVaultServiceResult> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);
      const trimmedKidId = requireKidId(kidId, ctx.createError);

      let validated;
      try {
        validated = validateVaultActionInput({
          amountCents: input?.amountCents,
          note: input?.note
        });
      } catch (error) {
        throw ctx.createError(
          'validation_error',
          error instanceof Error ? error.message : 'Invalid Vault pay-out amount.'
        );
      }

      const operationId = normalizeOptionalOperationId(input.operationId, ctx.createError);
      const payoutVault = ctx.requireStoreMethod('payoutVault');
      try {
        const result = await payoutVault({
          kidId: trimmedKidId,
          amountCents: validated.amountCents,
          note: validated.note,
          by: actor.id,
          at: now.toISOString(),
          operationId
        });
        return {
          member: ctx.toMemberView(result.member, now),
          ledgerEntry: result.ledgerEntry
        };
      } catch (error) {
        throw mapMoneyAdminStoreError(error, ctx.createError);
      }
    },

    async applyManualAdjustment(
      session: SessionContext | null | undefined,
      kidId: string,
      input: ManualAdjustmentCommandInput
    ): Promise<ManualAdjustmentServiceResult> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);
      const trimmedKidId = requireKidId(kidId, ctx.createError);

      let validated;
      try {
        validated = validateManualAdjustmentInput({
          direction: input?.direction,
          amountCents: input?.amountCents,
          note: input?.note
        });
      } catch (error) {
        throw ctx.createError(
          'validation_error',
          error instanceof Error ? error.message : 'Invalid manual adjustment.'
        );
      }

      const operationId = normalizeOptionalOperationId(input.operationId, ctx.createError);
      const applyManualAdjustment = ctx.requireStoreMethod('applyManualAdjustment');
      try {
        const result = await applyManualAdjustment({
          kidId: trimmedKidId,
          direction: validated.direction,
          amountCents: validated.amountCents,
          note: validated.note,
          by: actor.id,
          at: now.toISOString(),
          operationId
        });
        return {
          member: ctx.toMemberView(result.member, now),
          ledgerEntry: result.ledgerEntry
        };
      } catch (error) {
        throw mapMoneyAdminStoreError(error, ctx.createError);
      }
    }
  };
}
