import {
  mapStoreError,
  type ActiveKidAccessContext,
  type ParentAccessContext
} from './core-loop-service';
import type { Clock } from './domain';
import type {
  FamilyServiceErrorCode,
  FamilyServiceStore,
  MemberView,
  SessionContext
} from './family-service';
import type { CashoutRecord, FamilyStore, LedgerEntryRecord, MemberRecord } from './store';

export interface ApproveCashoutServiceResult {
  cashout: CashoutRecord;
  kidCashCents: number;
  spendableLedgerEntry: LedgerEntryRecord;
  vaultLedgerEntry: LedgerEntryRecord | null;
  member: MemberView;
}

export interface CashoutRuntimeContext {
  store: FamilyServiceStore;
  clock: Clock;
  createError: (code: FamilyServiceErrorCode, message: string) => Error;
  requireStoreMethod: <K extends keyof FamilyStore>(method: K) => FamilyStore[K];
  requireActiveKidAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ActiveKidAccessContext>;
  requireParentAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ParentAccessContext>;
  toMemberView: (record: MemberRecord, now: Date) => MemberView;
}

export interface CashoutServiceMethods {
  requestCashout(
    session: SessionContext | null | undefined,
    amountCents: number
  ): Promise<CashoutRecord>;
  approveCashout(
    session: SessionContext | null | undefined,
    cashoutId: string
  ): Promise<ApproveCashoutServiceResult>;
  denyCashout(
    session: SessionContext | null | undefined,
    cashoutId: string
  ): Promise<CashoutRecord>;
}

function requireCashoutId(
  cashoutId: string,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): string {
  const trimmed = typeof cashoutId === 'string' ? cashoutId.trim() : '';
  if (trimmed.length === 0) {
    throw createError('validation_error', 'Cash-out ID is required.');
  }
  return trimmed;
}

export function createCashoutMethods(ctx: CashoutRuntimeContext): CashoutServiceMethods {
  return {
    async requestCashout(
      session: SessionContext | null | undefined,
      amountCents: number
    ): Promise<CashoutRecord> {
      const now = ctx.clock.now();
      const { kid } = await ctx.requireActiveKidAccess(session, now);

      if (
        typeof amountCents !== 'number' ||
        !Number.isSafeInteger(amountCents) ||
        amountCents <= 0
      ) {
        throw ctx.createError('validation_error', 'Cash-out amount must be at least $0.01.');
      }

      const requestCashout = ctx.requireStoreMethod('requestCashout');
      try {
        return await requestCashout({
          kidId: kid.id,
          amountCents,
          createdAt: now.toISOString()
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async approveCashout(
      session: SessionContext | null | undefined,
      cashoutId: string
    ): Promise<ApproveCashoutServiceResult> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);
      const validCashoutId = requireCashoutId(cashoutId, ctx.createError);

      const approveCashout = ctx.requireStoreMethod('approveCashout');
      try {
        const result = await approveCashout({
          cashoutId: validCashoutId,
          decidedBy: actor.id,
          decidedAt: now.toISOString()
        });
        return {
          cashout: result.cashout,
          kidCashCents: result.kidCashCents,
          spendableLedgerEntry: result.spendableLedgerEntry,
          vaultLedgerEntry: result.vaultLedgerEntry,
          member: ctx.toMemberView(result.member, now)
        };
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async denyCashout(
      session: SessionContext | null | undefined,
      cashoutId: string
    ): Promise<CashoutRecord> {
      const now = ctx.clock.now();
      const { actor } = await ctx.requireParentAccess(session, now);
      const validCashoutId = requireCashoutId(cashoutId, ctx.createError);

      const denyCashout = ctx.requireStoreMethod('denyCashout');
      try {
        return await denyCashout({
          cashoutId: validCashoutId,
          decidedBy: actor.id,
          decidedAt: now.toISOString()
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    }
  };
}
