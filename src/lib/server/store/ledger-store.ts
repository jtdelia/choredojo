import { parseCashoutRecord, parseGoalRecord, parseLedgerEntryRecord } from './codecs';
import type { StoreContext } from './context';
import {
  COLLECTIONS,
  type CashoutRecord,
  type FamilyStore,
  type GoalRecord,
  type LedgerEntryRecord,
  type ListCashoutsOptions,
  type ListGoalsOptions,
  type ListLedgerEntriesOptions
} from './types';

export type LedgerStoreMethods = Pick<
  FamilyStore,
  'listLedgerEntries' | 'listGoals' | 'listCashouts'
>;

export function createLedgerStore(ctx: StoreContext): LedgerStoreMethods {
  return {
    async listLedgerEntries(options: ListLedgerEntriesOptions = {}): Promise<LedgerEntryRecord[]> {
      const collection = ctx.resolveDb().collection(COLLECTIONS.ledger);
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
      const collection = ctx.resolveDb().collection(COLLECTIONS.goals);
      const snap =
        options.kidId !== undefined
          ? await collection.where('kidId', '==', options.kidId).get()
          : await collection.get();

      const goals = snap.docs.map((doc) => parseGoalRecord(doc.id, doc.data()));
      return includeArchived ? goals : goals.filter((goal) => goal.archivedAt === undefined);
    },

    async listCashouts(options: ListCashoutsOptions = {}): Promise<CashoutRecord[]> {
      const collection = ctx.resolveDb().collection(COLLECTIONS.cashouts);
      const snap =
        options.kidId !== undefined
          ? await collection.where('kidId', '==', options.kidId).get()
          : options.status !== undefined
            ? await collection.where('status', '==', options.status).get()
            : await collection.get();

      let cashouts = snap.docs.map((doc) => parseCashoutRecord(doc.id, doc.data()));
      if (options.kidId !== undefined && options.status !== undefined) {
        cashouts = cashouts.filter((cashout) => cashout.status === options.status);
      }
      return cashouts.sort(
        (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
      );
    }
  };
}
