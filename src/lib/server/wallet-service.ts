import {
  computeKidAvailableCents,
  computeKidTotalBalanceCents,
  toLocalDay,
  type Clock,
  type LedgerEntryKind,
  type LedgerPlace,
  type LocalDay
} from './domain';
import type { ActiveKidAccessContext, KidSummary, ParentAccessContext } from './core-loop-service';
import type { FamilyServiceErrorCode, FamilyServiceStore, SessionContext } from './family-service';
import type { FamilyRecord, FamilyStore, GoalRecord, MemberRecord } from './store';

export interface KidWalletSummaryView {
  balanceCents: number;
  spendableCents: number;
  pendingCashoutsCents: number;
  availableCents: number;
  vaultCents: number;
  goalsCents: number;
  vaultPct: number;
  minCashoutCents: number;
  allowNegative: boolean;
}

export interface KidWalletGoalItemView {
  id: string;
  name: string;
  targetCents: number;
  balanceCents: number;
  remainingCents: number;
  progressPct: number;
  reached: boolean;
}

export interface KidWalletPendingCashoutView {
  id: string;
  amountCents: number;
  vaultShareCents: number;
  kidCashCents: number;
  createdAt: string;
}

export interface KidWalletLedgerEntryView {
  id: string;
  place: LedgerPlace;
  goalId?: string;
  goalName?: string;
  amountCents: number;
  kind: LedgerEntryKind;
  refId?: string;
  note?: string;
  at: string;
}

export interface KidWalletView {
  today: LocalDay;
  timezone: string;
  kid: KidSummary;
  summary: KidWalletSummaryView;
  goals: KidWalletGoalItemView[];
  pendingCashouts: KidWalletPendingCashoutView[];
  ledger: KidWalletLedgerEntryView[];
}

export interface WalletRuntimeContext {
  store: FamilyServiceStore;
  clock: Clock;
  createError: (code: FamilyServiceErrorCode, message: string) => Error;
  requireStoreMethod: <K extends keyof FamilyStore>(method: K) => FamilyStore[K];
  requireActiveKidAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ActiveKidAccessContext>;
  tryParentAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ParentAccessContext | null>;
}

export interface WalletServiceMethods {
  getKidWallet(session: SessionContext | null | undefined, kidId?: string): Promise<KidWalletView>;
}

function toKidSummary(member: MemberRecord): KidSummary {
  return {
    id: member.id,
    name: member.name,
    color: member.color,
    avatar: member.avatar
  };
}

function toWalletGoalItemView(goal: GoalRecord): KidWalletGoalItemView {
  const remainingCents = Math.max(0, goal.targetCents - goal.balanceCents);
  const progressPct =
    goal.targetCents > 0
      ? Math.min(100, Math.round((Math.max(0, goal.balanceCents) / goal.targetCents) * 100))
      : 100;

  return {
    id: goal.id,
    name: goal.name,
    targetCents: goal.targetCents,
    balanceCents: goal.balanceCents,
    remainingCents,
    progressPct,
    reached: remainingCents === 0 && goal.targetCents > 0
  };
}

export function createWalletMethods(ctx: WalletRuntimeContext): WalletServiceMethods {
  return {
    async getKidWallet(
      session: SessionContext | null | undefined,
      kidId?: string
    ): Promise<KidWalletView> {
      const now = ctx.clock.now();
      const normalizedKidId = kidId === undefined ? undefined : kidId.trim();

      if (normalizedKidId === '') {
        throw ctx.createError('validation_error', 'Kid ID must be a non-empty string.');
      }

      let targetKid: MemberRecord;
      let family: FamilyRecord;
      let today: LocalDay;

      if (normalizedKidId === undefined) {
        const active = await ctx.requireActiveKidAccess(session, now);
        targetKid = active.kid;
        family = active.family;
        today = active.today;
      } else if (session?.kind === 'kid') {
        const active = await ctx.requireActiveKidAccess(session, now);
        if (active.kid.id !== normalizedKidId) {
          throw ctx.createError('forbidden', 'You can only view your own wallet.');
        }
        targetKid = active.kid;
        family = active.family;
        today = active.today;
      } else {
        const parentAccess = await ctx.tryParentAccess(session, now);
        if (parentAccess !== null) {
          const getMember = ctx.requireStoreMethod('getMember');
          const member = await getMember(normalizedKidId);
          if (!member) {
            throw ctx.createError('not_found', `Kid "${normalizedKidId}" does not exist.`);
          }
          if (member.role !== 'kid') {
            throw ctx.createError('validation_error', `Member "${normalizedKidId}" is not a kid.`);
          }
          if (member.archivedAt !== undefined) {
            throw ctx.createError('not_found', `Kid "${normalizedKidId}" is archived.`);
          }
          targetKid = member;
          family = parentAccess.family;
          today = toLocalDay(now, parentAccess.family.timezone);
        } else {
          const active = await ctx.requireActiveKidAccess(session, now);
          if (active.kid.id !== normalizedKidId) {
            throw ctx.createError('forbidden', 'You can only view your own wallet.');
          }
          targetKid = active.kid;
          family = active.family;
          today = active.today;
        }
      }

      const listGoals = ctx.requireStoreMethod('listGoals');
      const listCashouts = ctx.requireStoreMethod('listCashouts');
      const listLedgerEntries = ctx.requireStoreMethod('listLedgerEntries');

      const [allKidGoals, pendingCashoutRecords, ledgerEntries] = await Promise.all([
        listGoals({ kidId: targetKid.id, includeArchived: true }),
        listCashouts({ kidId: targetKid.id, status: 'pending' }),
        listLedgerEntries({ kidId: targetKid.id })
      ]);

      const goalNameById = new Map<string, string>();
      let goalsCents = 0;
      const activeGoals: KidWalletGoalItemView[] = [];

      for (const goal of allKidGoals) {
        goalNameById.set(goal.id, goal.name);
        goalsCents += goal.balanceCents;
        if (goal.archivedAt === undefined) {
          activeGoals.push(toWalletGoalItemView(goal));
        }
      }

      activeGoals.sort((a, b) => a.name.localeCompare(b.name, 'en-US') || a.id.localeCompare(b.id));

      let pendingCashoutsCents = 0;
      const pendingCashouts: KidWalletPendingCashoutView[] = pendingCashoutRecords.map((record) => {
        pendingCashoutsCents += record.amountCents;
        return {
          id: record.id,
          amountCents: record.amountCents,
          vaultShareCents: record.vaultShareCents,
          kidCashCents: Math.max(0, record.amountCents - record.vaultShareCents),
          createdAt: record.createdAt
        };
      });

      const balanceCents = computeKidTotalBalanceCents(
        targetKid.spendableCents,
        targetKid.vaultCents,
        allKidGoals.map((goal) => goal.balanceCents)
      );
      const availableCents = computeKidAvailableCents(
        targetKid.spendableCents,
        pendingCashoutRecords.map((record) => record.amountCents)
      );

      const ledger: KidWalletLedgerEntryView[] = ledgerEntries.map((entry) => {
        const view: KidWalletLedgerEntryView = {
          id: entry.id,
          place: entry.place,
          amountCents: entry.amountCents,
          kind: entry.kind,
          at: entry.at
        };
        if (entry.goalId !== undefined) {
          view.goalId = entry.goalId;
          const resolvedGoalName = goalNameById.get(entry.goalId);
          if (resolvedGoalName !== undefined) {
            view.goalName = resolvedGoalName;
          }
        }
        if (entry.refId !== undefined) {
          view.refId = entry.refId;
        }
        if (entry.note !== undefined) {
          view.note = entry.note;
        }
        return view;
      });

      return {
        today,
        timezone: family.timezone,
        kid: toKidSummary(targetKid),
        summary: {
          balanceCents,
          spendableCents: targetKid.spendableCents,
          pendingCashoutsCents,
          availableCents,
          vaultCents: targetKid.vaultCents,
          goalsCents,
          vaultPct: targetKid.vaultPct,
          minCashoutCents: targetKid.minCashoutCents,
          allowNegative: targetKid.allowNegative
        },
        goals: activeGoals,
        pendingCashouts,
        ledger
      };
    }
  };
}
