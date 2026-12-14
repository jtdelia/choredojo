import type { DocumentData, QuerySnapshot } from 'firebase-admin/firestore';
import {
  parseChoreRecord,
  parseDeviceLinkRecord,
  parseFamilyRecord,
  parseHabitRecord,
  parseMemberRecord,
  parseSessionRecord
} from './codecs';
import type { StoreContext } from './context';
import {
  COLLECTIONS,
  type ExportedDocument,
  type FamilyDataExport,
  type FamilyStore
} from './types';

export type ExportStoreMethods = Pick<FamilyStore, 'exportAllFamilyData'>;

export function createExportStore(ctx: StoreContext): ExportStoreMethods {
  return {
    async exportAllFamilyData(): Promise<FamilyDataExport> {
      const firestore = ctx.resolveDb();
      const famRef = ctx.familyRef(firestore);

      return firestore.runTransaction(
        async (tx) => {
          const [
            familySnap,
            membersSnap,
            choresSnap,
            completionsSnap,
            requestsSnap,
            cashoutsSnap,
            goalsSnap,
            habitsSnap,
            habitChecksSnap,
            ledgerSnap,
            daysSnap,
            celebrationsSnap,
            sessionsSnap,
            deviceLinksSnap,
            jobRunsSnap
          ] = await Promise.all([
            tx.get(famRef),
            tx.get(firestore.collection(COLLECTIONS.members)),
            tx.get(firestore.collection(COLLECTIONS.chores)),
            tx.get(firestore.collection(COLLECTIONS.completions)),
            tx.get(firestore.collection(COLLECTIONS.requests)),
            tx.get(firestore.collection(COLLECTIONS.cashouts)),
            tx.get(firestore.collection(COLLECTIONS.goals)),
            tx.get(firestore.collection(COLLECTIONS.habits)),
            tx.get(firestore.collection(COLLECTIONS.habitChecks)),
            tx.get(firestore.collection(COLLECTIONS.ledger)),
            tx.get(firestore.collection(COLLECTIONS.days)),
            tx.get(firestore.collection(COLLECTIONS.celebrations)),
            tx.get(firestore.collection(COLLECTIONS.sessions)),
            tx.get(firestore.collection(COLLECTIONS.deviceLinks)),
            tx.get(firestore.collection(COLLECTIONS.jobRuns))
          ]);

          const mapRaw = (snap: QuerySnapshot<DocumentData>): ExportedDocument[] =>
            snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

          const family =
            familySnap.exists && familySnap.data() ? parseFamilyRecord(familySnap.data()!) : null;

          return {
            family,
            members: membersSnap.docs.map((doc) => parseMemberRecord(doc.id, doc.data())),
            chores: choresSnap.docs.map((doc) => parseChoreRecord(doc.id, doc.data())),
            completions: mapRaw(completionsSnap),
            requests: mapRaw(requestsSnap),
            cashouts: mapRaw(cashoutsSnap),
            goals: mapRaw(goalsSnap),
            habits: habitsSnap.docs.map((doc) => parseHabitRecord(doc.id, doc.data())),
            habitChecks: mapRaw(habitChecksSnap),
            ledger: mapRaw(ledgerSnap),
            days: mapRaw(daysSnap),
            celebrations: mapRaw(celebrationsSnap),
            sessions: sessionsSnap.docs.map((doc) => parseSessionRecord(doc.id, doc.data())),
            deviceLinks: deviceLinksSnap.docs.map((doc) =>
              parseDeviceLinkRecord(doc.id, doc.data())
            ),
            jobRuns: mapRaw(jobRunsSnap)
          };
        },
        { readOnly: true }
      );
    }
  };
}
