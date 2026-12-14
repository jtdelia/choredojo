import {
  assertCents,
  compareLocalDays,
  computePenaltyChargeCents,
  makeAllowanceLedgerId,
  makeDayRecordId,
  makeJobRunId,
  makePenaltyLedgerId,
  parseLocalDay,
  type DayRecord,
  type LocalDay,
  type RolloverJobStep
} from '$lib/server/domain';
import {
  parseDayRecord,
  parseJobRunRecord,
  parseLedgerEntryRecord,
  parseMemberRecord,
  serializeDayRecord,
  serializeJobRunRecord,
  serializeLedgerEntryRecord
} from './codecs';
import {
  bumpFamilyRevision,
  isAlreadyExistsError,
  readOptionalDoc,
  readRequiredFamily,
  requireDocFromSnapshot,
  requireFamilyFromSnapshot,
  runFamilyTransaction,
  type StoreContext
} from './context';
import {
  COLLECTIONS,
  StoreError,
  type AdvanceLastRolledOverDateResult,
  type ChargeMissedPenaltyInput,
  type ChargeMissedPenaltyResult,
  type FamilyRecord,
  type FamilyStore,
  type JobRunRecord,
  type LedgerEntryRecord,
  type ListDayRecordsOptions,
  type MemberRecord,
  type PayAllowanceInput,
  type PayAllowanceResult,
  type RecordJobRunInput,
  type RecordJobRunResult,
  type WriteDayRecordResult
} from './types';

export type RolloverStoreMethods = Pick<
  FamilyStore,
  | 'getJobRun'
  | 'recordJobRunIfAbsent'
  | 'getDayRecord'
  | 'listDayRecordsForKid'
  | 'writeDayRecordIfAbsent'
  | 'updateDayRecord'
  | 'chargeMissedPenaltyIdempotent'
  | 'payAllowanceIdempotent'
  | 'advanceLastRolledOverDate'
>;

export function createRolloverStore(ctx: StoreContext): RolloverStoreMethods {
  return {
    async getJobRun(step: RolloverJobStep, date: LocalDay): Promise<JobRunRecord | null> {
      const id = makeJobRunId(step, date);
      return readOptionalDoc(
        ctx.resolveDb().collection(COLLECTIONS.jobRuns).doc(id),
        parseJobRunRecord
      );
    },

    async recordJobRunIfAbsent(input: RecordJobRunInput): Promise<RecordJobRunResult> {
      const validDate = parseLocalDay(input.date);
      const id = makeJobRunId(input.step, validDate);
      const record: JobRunRecord = {
        id,
        step: input.step,
        date: validDate,
        ranAt: input.ranAt
      };

      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx }) => {
          const ref = firestore.collection(COLLECTIONS.jobRuns).doc(id);
          const snap = await tx.get(ref);
          if (snap.exists && snap.data()) {
            return {
              record: parseJobRunRecord(snap.id, snap.data()!),
              created: false
            };
          }
          tx.create(ref, serializeJobRunRecord(record));
          return {
            record,
            created: true
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          const existing = await readOptionalDoc(
            ctx.resolveDb().collection(COLLECTIONS.jobRuns).doc(id),
            parseJobRunRecord
          );
          if (existing) {
            return { record: existing, created: false };
          }
        }
        throw error;
      }
    },

    async getDayRecord(kidId: string, date: LocalDay): Promise<DayRecord | null> {
      const id = makeDayRecordId(kidId, date);
      return readOptionalDoc(ctx.resolveDb().collection(COLLECTIONS.days).doc(id), parseDayRecord);
    },

    async listDayRecordsForKid(
      kidId: string,
      options: ListDayRecordsOptions = {}
    ): Promise<DayRecord[]> {
      const startDate = options.startDate ? parseLocalDay(options.startDate) : undefined;
      const endDate = options.endDate ? parseLocalDay(options.endDate) : undefined;
      const snap = await ctx
        .resolveDb()
        .collection(COLLECTIONS.days)
        .where('kidId', '==', kidId)
        .get();

      return snap.docs
        .map((doc) => parseDayRecord(doc.id, doc.data()))
        .filter((record) => {
          if (startDate && compareLocalDays(record.date, startDate) < 0) {
            return false;
          }
          if (endDate && compareLocalDays(record.date, endDate) > 0) {
            return false;
          }
          return true;
        })
        .sort((a, b) => compareLocalDays(a.date, b.date));
    },

    async writeDayRecordIfAbsent(record: DayRecord): Promise<WriteDayRecordResult> {
      const validDate = parseLocalDay(record.date);
      const id = makeDayRecordId(record.kidId, validDate);
      const normalized: DayRecord = {
        ...record,
        id,
        date: validDate
      };

      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const dayRef = firestore.collection(COLLECTIONS.days).doc(id);
          const [famSnap, daySnap] = await Promise.all([tx.get(famRef), tx.get(dayRef)]);
          const family = requireFamilyFromSnapshot(famSnap);

          if (daySnap.exists && daySnap.data()) {
            return {
              record: parseDayRecord(daySnap.id, daySnap.data()!),
              created: false
            };
          }

          tx.create(dayRef, serializeDayRecord(normalized));
          bumpFamilyRevision(tx, famRef, family);
          return {
            record: normalized,
            created: true
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          const existing = await readOptionalDoc(
            ctx.resolveDb().collection(COLLECTIONS.days).doc(id),
            parseDayRecord
          );
          if (existing) {
            return { record: existing, created: false };
          }
        }
        throw error;
      }
    },

    async updateDayRecord(record: DayRecord): Promise<DayRecord> {
      const validDate = parseLocalDay(record.date);
      const id = makeDayRecordId(record.kidId, validDate);
      const normalized: DayRecord = {
        ...record,
        id,
        date: validDate
      };

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const family = await readRequiredFamily(tx, famRef);
        const dayRef = firestore.collection(COLLECTIONS.days).doc(id);
        tx.set(dayRef, serializeDayRecord(normalized));
        bumpFamilyRevision(tx, famRef, family);
        return normalized;
      });
    },

    async chargeMissedPenaltyIdempotent(
      input: ChargeMissedPenaltyInput
    ): Promise<ChargeMissedPenaltyResult> {
      const validDate = parseLocalDay(input.date);
      assertCents(input.penaltyCents);
      const ledgerId = makePenaltyLedgerId(input.choreId, input.kidId, validDate);

      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const memberRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
          const ledgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerId);

          const [famSnap, memberSnap, ledgerSnap] = await Promise.all([
            tx.get(famRef),
            tx.get(memberRef),
            tx.get(ledgerRef)
          ]);

          const family = requireFamilyFromSnapshot(famSnap);
          const member = requireDocFromSnapshot(
            memberSnap,
            parseMemberRecord,
            'member_not_found',
            `Member "${input.kidId}" does not exist.`
          );

          if (ledgerSnap.exists && ledgerSnap.data()) {
            return {
              ledgerEntry: parseLedgerEntryRecord(ledgerSnap.id, ledgerSnap.data()!),
              member,
              chargedCents: 0,
              created: false
            };
          }

          if (member.role !== 'kid') {
            throw new StoreError('member_not_kid', `Member "${input.kidId}" is not a Kid.`);
          }
          if (member.archivedAt !== undefined) {
            throw new StoreError('member_archived', `Kid "${input.kidId}" is archived.`);
          }

          const chargedCents = computePenaltyChargeCents({
            penaltyCents: input.penaltyCents,
            spendableCents: member.spendableCents,
            allowNegative: member.allowNegative
          });

          if (chargedCents <= 0) {
            return {
              ledgerEntry: null,
              member,
              chargedCents: 0,
              created: false
            };
          }

          const ledgerEntry: LedgerEntryRecord = {
            id: ledgerId,
            kidId: member.id,
            place: 'spendable',
            amountCents: -chargedCents,
            kind: 'penalty',
            refId: input.choreId,
            note: `Missed: ${input.choreName}`,
            at: input.at
          };

          const updatedMember: MemberRecord = {
            ...member,
            spendableCents: member.spendableCents - chargedCents
          };

          tx.create(ledgerRef, serializeLedgerEntryRecord(ledgerEntry));
          tx.update(memberRef, { spendableCents: updatedMember.spendableCents });
          bumpFamilyRevision(tx, famRef, family);

          return {
            ledgerEntry,
            member: updatedMember,
            chargedCents,
            created: true
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          const db = ctx.resolveDb();
          const [existingLedger, existingMember] = await Promise.all([
            readOptionalDoc(
              db.collection(COLLECTIONS.ledger).doc(ledgerId),
              parseLedgerEntryRecord
            ),
            readOptionalDoc(db.collection(COLLECTIONS.members).doc(input.kidId), parseMemberRecord)
          ]);
          if (existingMember) {
            return {
              ledgerEntry: existingLedger,
              member: existingMember,
              chargedCents: 0,
              created: false
            };
          }
        }
        throw error;
      }
    },

    async payAllowanceIdempotent(input: PayAllowanceInput): Promise<PayAllowanceResult> {
      const validDate = parseLocalDay(input.date);
      assertCents(input.amountCents);
      const ledgerId = makeAllowanceLedgerId(input.kidId, validDate);

      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const memberRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
          const ledgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerId);

          const [famSnap, memberSnap, ledgerSnap] = await Promise.all([
            tx.get(famRef),
            tx.get(memberRef),
            tx.get(ledgerRef)
          ]);

          const family = requireFamilyFromSnapshot(famSnap);
          const member = requireDocFromSnapshot(
            memberSnap,
            parseMemberRecord,
            'member_not_found',
            `Member "${input.kidId}" does not exist.`
          );

          if (ledgerSnap.exists && ledgerSnap.data()) {
            return {
              ledgerEntry: parseLedgerEntryRecord(ledgerSnap.id, ledgerSnap.data()!),
              member,
              paidCents: 0,
              created: false
            };
          }

          if (member.role !== 'kid') {
            throw new StoreError('member_not_kid', `Member "${input.kidId}" is not a Kid.`);
          }
          if (member.archivedAt !== undefined) {
            throw new StoreError('member_archived', `Kid "${input.kidId}" is archived.`);
          }

          if (input.amountCents <= 0) {
            return {
              ledgerEntry: null,
              member,
              paidCents: 0,
              created: false
            };
          }

          const ledgerEntry: LedgerEntryRecord = {
            id: ledgerId,
            kidId: member.id,
            place: 'spendable',
            amountCents: input.amountCents,
            kind: 'allowance',
            refId: validDate,
            note: 'Weekly allowance',
            at: input.at
          };

          const updatedMember: MemberRecord = {
            ...member,
            spendableCents: member.spendableCents + input.amountCents
          };

          tx.create(ledgerRef, serializeLedgerEntryRecord(ledgerEntry));
          tx.update(memberRef, { spendableCents: updatedMember.spendableCents });
          bumpFamilyRevision(tx, famRef, family);

          return {
            ledgerEntry,
            member: updatedMember,
            paidCents: input.amountCents,
            created: true
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          const db = ctx.resolveDb();
          const [existingLedger, existingMember] = await Promise.all([
            readOptionalDoc(
              db.collection(COLLECTIONS.ledger).doc(ledgerId),
              parseLedgerEntryRecord
            ),
            readOptionalDoc(db.collection(COLLECTIONS.members).doc(input.kidId), parseMemberRecord)
          ]);
          if (existingMember) {
            return {
              ledgerEntry: existingLedger,
              member: existingMember,
              paidCents: 0,
              created: false
            };
          }
        }
        throw error;
      }
    },

    async advanceLastRolledOverDate(date: LocalDay): Promise<AdvanceLastRolledOverDateResult> {
      const validDate = parseLocalDay(date);

      return runFamilyTransaction(ctx, async ({ tx, famRef }) => {
        const existing = await readRequiredFamily(tx, famRef);
        if (
          existing.lastRolledOverDate !== undefined &&
          compareLocalDays(existing.lastRolledOverDate, validDate) >= 0
        ) {
          return { family: existing, advanced: false };
        }

        const updated: FamilyRecord = {
          ...existing,
          lastRolledOverDate: validDate,
          rev: existing.rev + 1
        };
        tx.update(famRef, {
          lastRolledOverDate: validDate,
          rev: updated.rev
        });
        return { family: updated, advanced: true };
      });
    }
  };
}
