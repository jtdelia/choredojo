import { parseChoreRecord, serializeChoreRecord } from './codecs';
import {
  bumpFamilyRevision,
  readOptionalDoc,
  readRequiredFamily,
  requireDocFromSnapshot,
  requireFamilyFromSnapshot,
  runFamilyTransaction,
  type StoreContext
} from './context';
import {
  COLLECTIONS,
  type ChoreRecord,
  type CreateChoreInput,
  type FamilyStore,
  type UpdateChorePatch
} from './types';

export type ChoreStoreMethods = Pick<
  FamilyStore,
  'getChore' | 'listChores' | 'createChore' | 'updateChore' | 'setChoreEnabled' | 'archiveChore'
>;

export function createChoreStore(ctx: StoreContext): ChoreStoreMethods {
  return {
    async getChore(choreId: string): Promise<ChoreRecord | null> {
      return readOptionalDoc(
        ctx.resolveDb().collection(COLLECTIONS.chores).doc(choreId),
        parseChoreRecord
      );
    },

    async listChores(options: { includeArchived?: boolean } = {}): Promise<ChoreRecord[]> {
      const includeArchived = options.includeArchived ?? true;
      const snap = await ctx.resolveDb().collection(COLLECTIONS.chores).get();
      const chores = snap.docs.map((doc) => parseChoreRecord(doc.id, doc.data()));
      return includeArchived ? chores : chores.filter((chore) => chore.archivedAt === undefined);
    },

    async createChore(input: CreateChoreInput): Promise<ChoreRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const choreRef = input.id
          ? firestore.collection(COLLECTIONS.chores).doc(input.id)
          : firestore.collection(COLLECTIONS.chores).doc();
        const family = await readRequiredFamily(tx, famRef);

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
        bumpFamilyRevision(tx, famRef, family);
        return chore;
      });
    },

    async updateChore(choreId: string, patch: UpdateChorePatch): Promise<ChoreRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const choreRef = firestore.collection(COLLECTIONS.chores).doc(choreId);
        const [famSnap, choreSnap] = await Promise.all([tx.get(famRef), tx.get(choreRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          choreSnap,
          parseChoreRecord,
          'chore_not_found',
          `Chore "${choreId}" does not exist.`
        );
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
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async setChoreEnabled(choreId: string, enabled: boolean): Promise<ChoreRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const choreRef = firestore.collection(COLLECTIONS.chores).doc(choreId);
        const [famSnap, choreSnap] = await Promise.all([tx.get(famRef), tx.get(choreRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          choreSnap,
          parseChoreRecord,
          'chore_not_found',
          `Chore "${choreId}" does not exist.`
        );
        const updated: ChoreRecord = { ...existing, enabled };

        tx.update(choreRef, { enabled });
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async archiveChore(choreId: string, archivedAt: string): Promise<ChoreRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const choreRef = firestore.collection(COLLECTIONS.chores).doc(choreId);
        const [famSnap, choreSnap] = await Promise.all([tx.get(famRef), tx.get(choreRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          choreSnap,
          parseChoreRecord,
          'chore_not_found',
          `Chore "${choreId}" does not exist.`
        );
        const updated: ChoreRecord = { ...existing, archivedAt };

        tx.update(choreRef, { archivedAt });
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    }
  };
}
