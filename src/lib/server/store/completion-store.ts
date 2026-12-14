import {
  assertCents,
  computeKidTotalBalanceCents,
  isChoreDueOnDay,
  makeCompletionId,
  makeCompletionLedgerId,
  parseLocalDay,
  resolveChoreAssignmentForDay,
  type LocalDay
} from '$lib/server/domain';
import {
  parseChoreRecord,
  parseCompletionRecord,
  parseGoalRecord,
  parseMemberRecord,
  serializeCelebrationRecord,
  serializeCompletionRecord,
  serializeLedgerEntryRecord
} from './codecs';
import {
  assertNever,
  bumpFamilyRevision,
  isAlreadyExistsError,
  readOptionalDoc,
  requireDocFromSnapshot,
  requireFamilyFromSnapshot,
  runFamilyTransaction,
  type StoreContext
} from './context';
import {
  COLLECTIONS,
  StoreError,
  type ApproveCompletionInput,
  type ApproveCompletionResult,
  type CelebrationRecord,
  type CompletionRecord,
  type FamilyStore,
  type LedgerEntryRecord,
  type MemberRecord,
  type SendBackCompletionInput,
  type SubmitCompletionInput,
  type UndoCompletionInput
} from './types';

export type CompletionStoreMethods = Pick<
  FamilyStore,
  | 'getCompletion'
  | 'listCompletionsForDate'
  | 'listPendingCompletions'
  | 'listCompletionsForKidOnDate'
  | 'submitCompletion'
  | 'undoPendingCompletion'
  | 'sendBackCompletion'
  | 'approveCompletion'
>;

export function createCompletionStore(ctx: StoreContext): CompletionStoreMethods {
  async function listCompletionsForDate(date: LocalDay): Promise<CompletionRecord[]> {
    const validDate = parseLocalDay(date);
    const snap = await ctx
      .resolveDb()
      .collection(COLLECTIONS.completions)
      .where('date', '==', validDate)
      .get();
    return snap.docs
      .map((doc) => parseCompletionRecord(doc.id, doc.data()))
      .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.id.localeCompare(b.id));
  }

  return {
    async getCompletion(completionId: string): Promise<CompletionRecord | null> {
      return readOptionalDoc(
        ctx.resolveDb().collection(COLLECTIONS.completions).doc(completionId),
        parseCompletionRecord
      );
    },

    listCompletionsForDate,

    async listPendingCompletions(options: { kidId?: string } = {}): Promise<CompletionRecord[]> {
      const snap = await ctx
        .resolveDb()
        .collection(COLLECTIONS.completions)
        .where('status', '==', 'pending')
        .get();
      let items = snap.docs.map((doc) => parseCompletionRecord(doc.id, doc.data()));
      if (options.kidId !== undefined) {
        items = items.filter((item) => item.kidId === options.kidId);
      }
      return items.sort(
        (a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.id.localeCompare(b.id)
      );
    },

    async listCompletionsForKidOnDate(kidId: string, date: LocalDay): Promise<CompletionRecord[]> {
      const allOnDate = await listCompletionsForDate(date);
      return allOnDate.filter((item) => item.kidId === kidId);
    },

    async submitCompletion(input: SubmitCompletionInput): Promise<CompletionRecord> {
      const validDate = parseLocalDay(input.date);

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const choreRef = firestore.collection(COLLECTIONS.chores).doc(input.choreId);
        const kidRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);

        const [famSnap, choreSnap, kidSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(choreRef),
          tx.get(kidRef)
        ]);
        const family = requireFamilyFromSnapshot(famSnap);
        const chore = requireDocFromSnapshot(
          choreSnap,
          parseChoreRecord,
          'chore_not_found',
          `Chore "${input.choreId}" does not exist.`
        );
        const kid = requireDocFromSnapshot(
          kidSnap,
          parseMemberRecord,
          'member_not_found',
          `Member "${input.kidId}" does not exist.`
        );

        if (kid.role !== 'kid') {
          throw new StoreError('member_not_kid', `Member "${input.kidId}" is not a Kid.`);
        }
        if (kid.archivedAt !== undefined) {
          throw new StoreError('member_archived', `Kid "${input.kidId}" is archived.`);
        }
        if (!isChoreDueOnDay(chore, validDate)) {
          throw new StoreError('chore_not_due', 'This chore is not due on the selected day.');
        }

        const effective = resolveChoreAssignmentForDay(chore, validDate);
        if (!effective.kidIds.includes(kid.id)) {
          throw new StoreError('chore_not_assigned', 'This chore is not assigned to this kid.');
        }

        const completionId = makeCompletionId({
          choreId: chore.id,
          mode: effective.mode,
          kidId: kid.id,
          date: validDate
        });
        const completionRef = firestore.collection(COLLECTIONS.completions).doc(completionId);
        const existingSnap = await tx.get(completionRef);

        if (existingSnap.exists && existingSnap.data()) {
          const existing = parseCompletionRecord(existingSnap.id, existingSnap.data()!);
          switch (existing.status) {
            case 'pending':
            case 'approved':
              if (effective.mode === 'race' && existing.kidId !== kid.id) {
                throw new StoreError(
                  'completion_already_claimed',
                  'Another kid has already claimed this chore.'
                );
              }
              throw new StoreError(
                'completion_already_exists',
                'Completion has already been submitted.'
              );
            case 'sent_back':
              break;
            default:
              assertNever(existing.status);
          }
        }

        const completion: CompletionRecord = {
          id: completionId,
          choreId: chore.id,
          kidId: kid.id,
          date: validDate,
          mode: effective.mode,
          status: 'pending',
          rewardCents: chore.rewardCents,
          submittedAt: input.submittedAt
        };

        tx.set(completionRef, serializeCompletionRecord(completion));
        bumpFamilyRevision(tx, famRef, family);
        return completion;
      });
    },

    async undoPendingCompletion(input: UndoCompletionInput): Promise<CompletionRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const completionRef = firestore.collection(COLLECTIONS.completions).doc(input.completionId);
        const [famSnap, completionSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(completionRef)
        ]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          completionSnap,
          parseCompletionRecord,
          'completion_not_found',
          `Completion "${input.completionId}" does not exist.`
        );

        if (existing.kidId !== input.kidId) {
          throw new StoreError(
            'completion_not_owner',
            'Only the kid who submitted this completion can undo it.'
          );
        }
        if (existing.status !== 'pending') {
          throw new StoreError('completion_not_pending', 'Only pending completions can be undone.');
        }

        tx.delete(completionRef);
        bumpFamilyRevision(tx, famRef, family);
        return existing;
      });
    },

    async sendBackCompletion(input: SendBackCompletionInput): Promise<CompletionRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const completionRef = firestore.collection(COLLECTIONS.completions).doc(input.completionId);
        const [famSnap, completionSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(completionRef)
        ]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          completionSnap,
          parseCompletionRecord,
          'completion_not_found',
          `Completion "${input.completionId}" does not exist.`
        );

        if (existing.status !== 'pending') {
          throw new StoreError(
            'completion_not_pending',
            'Only pending completions can be sent back.'
          );
        }
        if (
          (input.expectedSubmittedAt !== undefined &&
            existing.submittedAt !== input.expectedSubmittedAt) ||
          (input.expectedKidId !== undefined && existing.kidId !== input.expectedKidId)
        ) {
          throw new StoreError(
            'completion_stale',
            'This completion changed since you loaded the approvals queue.'
          );
        }

        const updated: CompletionRecord = {
          id: existing.id,
          choreId: existing.choreId,
          kidId: existing.kidId,
          date: existing.date,
          mode: existing.mode,
          status: 'sent_back',
          rewardCents: existing.rewardCents,
          submittedAt: existing.submittedAt,
          decidedAt: input.decidedAt,
          decidedBy: input.decidedBy
        };
        const trimmedReason = input.reason?.trim();
        if (trimmedReason && trimmedReason.length > 0) {
          updated.reason = trimmedReason;
        }

        tx.set(completionRef, serializeCompletionRecord(updated));
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async approveCompletion(input: ApproveCompletionInput): Promise<ApproveCompletionResult> {
      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const completionRef = firestore
            .collection(COLLECTIONS.completions)
            .doc(input.completionId);
          const [famSnap, completionSnap] = await Promise.all([
            tx.get(famRef),
            tx.get(completionRef)
          ]);
          const family = requireFamilyFromSnapshot(famSnap);
          const existing = requireDocFromSnapshot(
            completionSnap,
            parseCompletionRecord,
            'completion_not_found',
            `Completion "${input.completionId}" does not exist.`
          );
          if (existing.status !== 'pending') {
            throw new StoreError(
              'completion_not_pending',
              'Only pending completions can be approved.'
            );
          }
          if (
            (input.expectedSubmittedAt !== undefined &&
              existing.submittedAt !== input.expectedSubmittedAt) ||
            (input.expectedKidId !== undefined && existing.kidId !== input.expectedKidId)
          ) {
            throw new StoreError(
              'completion_stale',
              'This completion changed since you loaded the approvals queue.'
            );
          }

          const memberRef = firestore.collection(COLLECTIONS.members).doc(existing.kidId);
          const choreRef = firestore.collection(COLLECTIONS.chores).doc(existing.choreId);
          const goalsQuery = firestore
            .collection(COLLECTIONS.goals)
            .where('kidId', '==', existing.kidId);

          const [memberSnap, choreSnap, goalsSnap] = await Promise.all([
            tx.get(memberRef),
            tx.get(choreRef),
            tx.get(goalsQuery)
          ]);
          const member = requireDocFromSnapshot(
            memberSnap,
            parseMemberRecord,
            'member_not_found',
            `Member "${existing.kidId}" does not exist.`
          );
          if (member.role !== 'kid') {
            throw new StoreError('member_not_kid', `Member "${existing.kidId}" is not a Kid.`);
          }

          assertCents(existing.rewardCents);
          const goalBalances = goalsSnap.docs.map(
            (doc) => parseGoalRecord(doc.id, doc.data()).balanceCents
          );
          const oldBalanceCents = computeKidTotalBalanceCents(
            member.spendableCents,
            member.vaultCents,
            goalBalances
          );
          const newBalanceCents = oldBalanceCents + existing.rewardCents;
          const choreTitle =
            choreSnap.exists && choreSnap.data()
              ? parseChoreRecord(choreSnap.id, choreSnap.data()!).name
              : 'Chore';

          const updatedCompletion: CompletionRecord = {
            id: existing.id,
            choreId: existing.choreId,
            kidId: existing.kidId,
            date: existing.date,
            mode: existing.mode,
            status: 'approved',
            rewardCents: existing.rewardCents,
            submittedAt: existing.submittedAt,
            decidedAt: input.decidedAt,
            decidedBy: input.decidedBy
          };

          const ledgerId = makeCompletionLedgerId(existing.id);
          const ledgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerId);
          const ledgerEntry: LedgerEntryRecord = {
            id: ledgerId,
            kidId: existing.kidId,
            place: 'spendable',
            amountCents: existing.rewardCents,
            kind: 'chore_reward',
            refId: existing.id,
            note: choreTitle,
            by: input.decidedBy,
            at: input.decidedAt
          };

          const updatedMember: MemberRecord = {
            ...member,
            spendableCents: member.spendableCents + existing.rewardCents
          };

          const celebrationRef = input.celebrationId
            ? firestore.collection(COLLECTIONS.celebrations).doc(input.celebrationId)
            : firestore.collection(COLLECTIONS.celebrations).doc();
          const celebration: CelebrationRecord = {
            id: celebrationRef.id,
            kidId: existing.kidId,
            kind: 'approval',
            payload: {
              source: 'completion',
              refId: existing.id,
              title: choreTitle,
              amountCents: existing.rewardCents,
              oldBalanceCents,
              newBalanceCents
            },
            createdAt: input.decidedAt
          };

          // Strict tx.create() on deterministic ledger key enforces idempotency against double payment.
          tx.create(ledgerRef, serializeLedgerEntryRecord(ledgerEntry));
          tx.set(completionRef, serializeCompletionRecord(updatedCompletion));
          tx.update(memberRef, { spendableCents: updatedMember.spendableCents });
          tx.set(celebrationRef, serializeCelebrationRecord(celebration));
          bumpFamilyRevision(tx, famRef, family);

          return {
            completion: updatedCompletion,
            ledgerEntry,
            celebration,
            member: updatedMember
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'A ledger entry already exists for this completion.'
          );
        }
        throw error;
      }
    }
  };
}
