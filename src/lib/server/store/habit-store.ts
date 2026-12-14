import { parseHabitRecord, serializeHabitRecord } from './codecs';
import {
  bumpFamilyRevision,
  readRequiredFamily,
  runFamilyTransaction,
  type StoreContext
} from './context';
import { COLLECTIONS, type CreateHabitInput, type FamilyStore, type HabitRecord } from './types';

export type HabitStoreMethods = Pick<FamilyStore, 'listHabits' | 'createHabit'>;

export function createHabitStore(ctx: StoreContext): HabitStoreMethods {
  return {
    async listHabits(): Promise<HabitRecord[]> {
      const snap = await ctx.resolveDb().collection(COLLECTIONS.habits).get();
      return snap.docs.map((doc) => parseHabitRecord(doc.id, doc.data()));
    },

    async createHabit(input: CreateHabitInput): Promise<HabitRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const habitRef = input.id
          ? firestore.collection(COLLECTIONS.habits).doc(input.id)
          : firestore.collection(COLLECTIONS.habits).doc();
        const family = await readRequiredFamily(tx, famRef);
        const habit: HabitRecord = {
          id: habitRef.id,
          name: input.name,
          icon: input.icon,
          starter: input.starter
        };

        tx.set(habitRef, serializeHabitRecord(habit));
        bumpFamilyRevision(tx, famRef, family);
        return habit;
      });
    }
  };
}
