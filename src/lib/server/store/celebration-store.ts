import { compareCelebrations, parseCelebrationRecord } from './codecs';
import {
  bumpFamilyRevision,
  requireFamilyFromSnapshot,
  runFamilyTransaction,
  type StoreContext
} from './context';
import { COLLECTIONS, type CelebrationRecord, type FamilyStore } from './types';

export type CelebrationStoreMethods = Pick<
  FamilyStore,
  'listUnseenCelebrationsForKid' | 'markCelebrationsSeen'
>;

export function createCelebrationStore(ctx: StoreContext): CelebrationStoreMethods {
  return {
    async listUnseenCelebrationsForKid(kidId: string): Promise<CelebrationRecord[]> {
      const snap = await ctx
        .resolveDb()
        .collection(COLLECTIONS.celebrations)
        .where('kidId', '==', kidId)
        .get();
      return snap.docs
        .map((doc) => parseCelebrationRecord(doc.id, doc.data()))
        .filter((item) => item.seenAt === undefined)
        .sort(compareCelebrations);
    },

    async markCelebrationsSeen(
      kidId: string,
      celebrationIds: readonly string[],
      seenAt: string
    ): Promise<number> {
      const uniqueIds = Array.from(
        new Set(celebrationIds.map((id) => id.trim()).filter((id) => id.length > 0))
      );
      if (uniqueIds.length === 0) {
        return 0;
      }

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const refs = uniqueIds.map((id) => firestore.collection(COLLECTIONS.celebrations).doc(id));
        const [famSnap, ...snaps] = await Promise.all([
          tx.get(famRef),
          ...refs.map((ref) => tx.get(ref))
        ]);
        const family = requireFamilyFromSnapshot(famSnap);
        let updatedCount = 0;

        for (let i = 0; i < snaps.length; i++) {
          const snap = snaps[i];
          if (!snap.exists || !snap.data()) {
            continue;
          }
          const record = parseCelebrationRecord(snap.id, snap.data()!);
          if (record.kidId !== kidId || record.seenAt !== undefined) {
            continue;
          }
          tx.update(refs[i], { seenAt });
          updatedCount += 1;
        }

        if (updatedCount > 0) {
          bumpFamilyRevision(tx, famRef, family);
        }
        return updatedCount;
      });
    }
  };
}
