import {
  assertCents,
  computeGoalDepositCapCents,
  computeKidAvailableCents,
  makeGoalDepositLedgerIds,
  validateGoalName,
  validateGoalTargetCents
} from '$lib/server/domain';
import {
  parseCashoutRecord,
  parseGoalRecord,
  parseMemberRecord,
  serializeGoalRecord,
  serializeLedgerEntryRecord
} from './codecs';
import {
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
  type CreateGoalInput,
  type DepositToGoalInput,
  type DepositToGoalResult,
  type FamilyStore,
  type GoalRecord,
  type LedgerEntryRecord,
  type MemberRecord,
  type UpdateGoalInput
} from './types';

export type GoalStoreMethods = Pick<
  FamilyStore,
  'getGoal' | 'createGoal' | 'updateGoal' | 'depositToGoal'
>;

export function createGoalStore(ctx: StoreContext): GoalStoreMethods {
  return {
    async getGoal(goalId: string): Promise<GoalRecord | null> {
      return readOptionalDoc(
        ctx.resolveDb().collection(COLLECTIONS.goals).doc(goalId),
        parseGoalRecord
      );
    },

    async createGoal(input: CreateGoalInput): Promise<GoalRecord> {
      const name = validateGoalName(input.name);
      const targetCents = validateGoalTargetCents(input.targetCents);

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const kidRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
        const goalRef = input.id
          ? firestore.collection(COLLECTIONS.goals).doc(input.id)
          : firestore.collection(COLLECTIONS.goals).doc();

        const [famSnap, kidSnap] = await Promise.all([tx.get(famRef), tx.get(kidRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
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

        const record: GoalRecord = {
          id: goalRef.id,
          kidId: kid.id,
          name,
          targetCents,
          balanceCents: 0
        };

        tx.set(goalRef, serializeGoalRecord(record));
        bumpFamilyRevision(tx, famRef, family);
        return record;
      });
    },

    async updateGoal(input: UpdateGoalInput): Promise<GoalRecord> {
      const nextName = input.name !== undefined ? validateGoalName(input.name) : undefined;
      const nextTargetCents =
        input.targetCents !== undefined ? validateGoalTargetCents(input.targetCents) : undefined;

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const goalRef = firestore.collection(COLLECTIONS.goals).doc(input.goalId);
        const [famSnap, goalSnap] = await Promise.all([tx.get(famRef), tx.get(goalRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          goalSnap,
          parseGoalRecord,
          'goal_not_found',
          `Goal "${input.goalId}" does not exist.`
        );

        if (input.kidId !== undefined && existing.kidId !== input.kidId) {
          throw new StoreError('goal_not_owner', 'You can only edit your own goals.');
        }
        if (existing.archivedAt !== undefined) {
          throw new StoreError('goal_archived', 'Archived goals cannot be edited.');
        }
        if (
          nextTargetCents !== undefined &&
          !input.allowTargetBelowBalance &&
          nextTargetCents < existing.balanceCents
        ) {
          throw new StoreError(
            'goal_target_below_balance',
            'Goal target cannot be lowered below the amount already saved.'
          );
        }

        const updated: GoalRecord = {
          id: existing.id,
          kidId: existing.kidId,
          name: nextName ?? existing.name,
          targetCents: nextTargetCents ?? existing.targetCents,
          balanceCents: existing.balanceCents
        };

        tx.set(goalRef, serializeGoalRecord(updated));
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async depositToGoal(input: DepositToGoalInput): Promise<DepositToGoalResult> {
      assertCents(input.amountCents);
      if (input.amountCents <= 0) {
        throw new RangeError('Deposit amount must be a positive whole number of cents.');
      }

      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const goalRef = firestore.collection(COLLECTIONS.goals).doc(input.goalId);
          const memberRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
          const cashoutsQuery = firestore
            .collection(COLLECTIONS.cashouts)
            .where('kidId', '==', input.kidId);

          const [famSnap, goalSnap, memberSnap, cashoutsSnap] = await Promise.all([
            tx.get(famRef),
            tx.get(goalRef),
            tx.get(memberRef),
            tx.get(cashoutsQuery)
          ]);

          const family = requireFamilyFromSnapshot(famSnap);
          const existingGoal = requireDocFromSnapshot(
            goalSnap,
            parseGoalRecord,
            'goal_not_found',
            `Goal "${input.goalId}" does not exist.`
          );
          const member = requireDocFromSnapshot(
            memberSnap,
            parseMemberRecord,
            'member_not_found',
            `Member "${input.kidId}" does not exist.`
          );

          if (member.role !== 'kid') {
            throw new StoreError('member_not_kid', `Member "${input.kidId}" is not a Kid.`);
          }
          if (member.archivedAt !== undefined) {
            throw new StoreError('member_archived', `Kid "${input.kidId}" is archived.`);
          }
          if (existingGoal.kidId !== member.id) {
            throw new StoreError('goal_not_owner', 'You can only add money to your own goals.');
          }
          if (existingGoal.archivedAt !== undefined) {
            throw new StoreError('goal_archived', 'Cannot add money to an archived goal.');
          }

          const pendingCashoutAmounts: number[] = [];
          for (const doc of cashoutsSnap.docs) {
            const cashout = parseCashoutRecord(doc.id, doc.data());
            if (cashout.status === 'pending') {
              pendingCashoutAmounts.push(cashout.amountCents);
            }
          }

          const availableBeforeCents = computeKidAvailableCents(
            member.spendableCents,
            pendingCashoutAmounts
          );
          const remainingBeforeCents = Math.max(
            0,
            existingGoal.targetCents - existingGoal.balanceCents
          );

          if (remainingBeforeCents <= 0) {
            throw new StoreError(
              'goal_already_reached',
              'This goal has already reached its target.'
            );
          }

          // Cap at min(Available, targetCents - balanceCents) regardless of member.allowNegative.
          const maxDepositCents = computeGoalDepositCapCents(
            availableBeforeCents,
            existingGoal.targetCents,
            existingGoal.balanceCents
          );
          if (maxDepositCents <= 0) {
            throw new StoreError(
              'insufficient_available',
              'Not enough available money to add to this goal.'
            );
          }

          const depositedCents = Math.min(input.amountCents, maxDepositCents);
          const depositId =
            input.depositId !== undefined
              ? input.depositId.trim()
              : firestore.collection(COLLECTIONS.ledger).doc().id;
          const ledgerIds = makeGoalDepositLedgerIds(depositId);

          const spendableLedgerRef = firestore
            .collection(COLLECTIONS.ledger)
            .doc(ledgerIds.spendableId);
          const goalLedgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerIds.goalId);

          const trimmedNote = input.note?.trim();
          const note =
            trimmedNote && trimmedNote.length > 0 ? trimmedNote : `Saved for ${existingGoal.name}`;

          const spendableLedgerEntry: LedgerEntryRecord = {
            id: ledgerIds.spendableId,
            kidId: member.id,
            place: 'spendable',
            amountCents: -depositedCents,
            kind: 'goal_deposit',
            refId: depositId,
            note,
            at: input.at
          };
          const goalLedgerEntry: LedgerEntryRecord = {
            id: ledgerIds.goalId,
            kidId: member.id,
            place: 'goal',
            goalId: existingGoal.id,
            amountCents: depositedCents,
            kind: 'goal_deposit',
            refId: depositId,
            note,
            at: input.at
          };
          if (input.by !== undefined && input.by.trim().length > 0) {
            const by = input.by.trim();
            spendableLedgerEntry.by = by;
            goalLedgerEntry.by = by;
          }

          const nextSpendableCents = member.spendableCents - depositedCents;
          const nextGoalBalanceCents = existingGoal.balanceCents + depositedCents;

          const updatedGoal: GoalRecord = {
            ...existingGoal,
            balanceCents: nextGoalBalanceCents
          };
          const updatedMember: MemberRecord = {
            ...member,
            spendableCents: nextSpendableCents
          };

          tx.update(memberRef, { spendableCents: nextSpendableCents });
          tx.update(goalRef, { balanceCents: nextGoalBalanceCents });
          tx.create(spendableLedgerRef, serializeLedgerEntryRecord(spendableLedgerEntry));
          tx.create(goalLedgerRef, serializeLedgerEntryRecord(goalLedgerEntry));
          bumpFamilyRevision(tx, famRef, family);

          return {
            goal: updatedGoal,
            member: updatedMember,
            depositedCents,
            availableBeforeCents,
            remainingBeforeCents,
            spendableLedgerEntry,
            goalLedgerEntry
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'This goal deposit has already been recorded.'
          );
        }
        throw error;
      }
    }
  };
}
