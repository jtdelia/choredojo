import {
  assertCents,
  computeGoalDepositCapCents,
  computeKidAvailableCents,
  formatCents,
  makeGoalDepositLedgerIds,
  makeGoalPayoutLedgerId,
  makeGoalToGoalTransferLedgerIds,
  makeGoalToVaultTransferLedgerIds,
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
  type ArchiveGoalStoreInput,
  type CreateGoalInput,
  type DepositToGoalInput,
  type DepositToGoalResult,
  type FamilyStore,
  type GoalRecord,
  type LedgerEntryRecord,
  type MemberRecord,
  type MoveGoalMoneyToGoalStoreInput,
  type MoveGoalMoneyToGoalStoreResult,
  type MoveGoalMoneyToVaultStoreInput,
  type MoveGoalMoneyToVaultStoreResult,
  type PayoutGoalStoreInput,
  type PayoutGoalStoreResult,
  type UpdateGoalInput
} from './types';

export type GoalStoreMethods = Pick<
  FamilyStore,
  | 'getGoal'
  | 'createGoal'
  | 'updateGoal'
  | 'depositToGoal'
  | 'moveGoalMoneyToGoal'
  | 'moveGoalMoneyToVault'
  | 'payoutGoal'
  | 'archiveGoal'
>;

function requireActiveKidMember(member: MemberRecord): void {
  if (member.role !== 'kid') {
    throw new StoreError('member_not_kid', `Member "${member.id}" is not a Kid.`);
  }
  if (member.archivedAt !== undefined) {
    throw new StoreError('member_archived', `Kid "${member.name}" is archived.`);
  }
}

function resolveOptionalNote(note: string | undefined, fallback: string): string {
  const trimmed = typeof note === 'string' ? note.trim() : '';
  return trimmed.length > 0 ? trimmed : fallback;
}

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

        const memberRef = firestore.collection(COLLECTIONS.members).doc(existing.kidId);
        const memberSnap = await tx.get(memberRef);
        const member = requireDocFromSnapshot(
          memberSnap,
          parseMemberRecord,
          'member_not_found',
          `Member "${existing.kidId}" does not exist.`
        );
        requireActiveKidMember(member);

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
    },

    async moveGoalMoneyToGoal(
      input: MoveGoalMoneyToGoalStoreInput
    ): Promise<MoveGoalMoneyToGoalStoreResult> {
      assertCents(input.amountCents);
      if (input.amountCents <= 0) {
        throw new RangeError('Transfer amount must be a positive whole number of cents.');
      }
      if (input.sourceGoalId === input.targetGoalId) {
        throw new StoreError('goal_same_target', 'Choose a different goal to move money into.');
      }

      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const sourceRef = firestore.collection(COLLECTIONS.goals).doc(input.sourceGoalId);
          const targetRef = firestore.collection(COLLECTIONS.goals).doc(input.targetGoalId);

          const [famSnap, sourceSnap, targetSnap] = await Promise.all([
            tx.get(famRef),
            tx.get(sourceRef),
            tx.get(targetRef)
          ]);

          const family = requireFamilyFromSnapshot(famSnap);
          const sourceGoal = requireDocFromSnapshot(
            sourceSnap,
            parseGoalRecord,
            'goal_not_found',
            `Goal "${input.sourceGoalId}" does not exist.`
          );
          const targetGoal = requireDocFromSnapshot(
            targetSnap,
            parseGoalRecord,
            'goal_not_found',
            `Goal "${input.targetGoalId}" does not exist.`
          );

          if (sourceGoal.kidId !== targetGoal.kidId) {
            throw new StoreError(
              'goal_different_kid',
              'Money can only be moved between goals belonging to the same kid.'
            );
          }

          const memberRef = firestore.collection(COLLECTIONS.members).doc(sourceGoal.kidId);
          const memberSnap = await tx.get(memberRef);
          const member = requireDocFromSnapshot(
            memberSnap,
            parseMemberRecord,
            'member_not_found',
            `Member "${sourceGoal.kidId}" does not exist.`
          );
          requireActiveKidMember(member);

          if (sourceGoal.archivedAt !== undefined || targetGoal.archivedAt !== undefined) {
            throw new StoreError(
              'goal_archived',
              'Archived goals cannot send or receive transfers.'
            );
          }
          if (input.amountCents > sourceGoal.balanceCents) {
            throw new StoreError(
              'insufficient_goal_balance',
              `Cannot move ${formatCents(input.amountCents)} because "${sourceGoal.name}" holds ${formatCents(sourceGoal.balanceCents)}.`
            );
          }

          const transferId =
            input.transferId !== undefined
              ? input.transferId.trim()
              : firestore.collection(COLLECTIONS.ledger).doc().id;
          const ledgerIds = makeGoalToGoalTransferLedgerIds(transferId);

          const sourceLedgerRef = firestore
            .collection(COLLECTIONS.ledger)
            .doc(ledgerIds.sourceGoalId);
          const targetLedgerRef = firestore
            .collection(COLLECTIONS.ledger)
            .doc(ledgerIds.targetGoalId);

          const sourceNote = resolveOptionalNote(input.note, `Moved to ${targetGoal.name}`);
          const targetNote = resolveOptionalNote(input.note, `Moved from ${sourceGoal.name}`);

          const sourceLedgerEntry: LedgerEntryRecord = {
            id: ledgerIds.sourceGoalId,
            kidId: member.id,
            place: 'goal',
            goalId: sourceGoal.id,
            amountCents: -input.amountCents,
            kind: 'goal_transfer_out',
            refId: transferId,
            note: sourceNote,
            by: input.by,
            at: input.at
          };
          const targetLedgerEntry: LedgerEntryRecord = {
            id: ledgerIds.targetGoalId,
            kidId: member.id,
            place: 'goal',
            goalId: targetGoal.id,
            amountCents: input.amountCents,
            kind: 'goal_transfer_in',
            refId: transferId,
            note: targetNote,
            by: input.by,
            at: input.at
          };

          const updatedSource: GoalRecord = {
            ...sourceGoal,
            balanceCents: sourceGoal.balanceCents - input.amountCents
          };
          const updatedTarget: GoalRecord = {
            ...targetGoal,
            balanceCents: targetGoal.balanceCents + input.amountCents
          };

          tx.update(sourceRef, { balanceCents: updatedSource.balanceCents });
          tx.update(targetRef, { balanceCents: updatedTarget.balanceCents });
          tx.create(sourceLedgerRef, serializeLedgerEntryRecord(sourceLedgerEntry));
          tx.create(targetLedgerRef, serializeLedgerEntryRecord(targetLedgerEntry));
          bumpFamilyRevision(tx, famRef, family);

          return {
            sourceGoal: updatedSource,
            targetGoal: updatedTarget,
            sourceLedgerEntry,
            targetLedgerEntry
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'This goal transfer has already been recorded.'
          );
        }
        throw error;
      }
    },

    async moveGoalMoneyToVault(
      input: MoveGoalMoneyToVaultStoreInput
    ): Promise<MoveGoalMoneyToVaultStoreResult> {
      assertCents(input.amountCents);
      if (input.amountCents <= 0) {
        throw new RangeError('Transfer amount must be a positive whole number of cents.');
      }

      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const goalRef = firestore.collection(COLLECTIONS.goals).doc(input.goalId);
          const [famSnap, goalSnap] = await Promise.all([tx.get(famRef), tx.get(goalRef)]);

          const family = requireFamilyFromSnapshot(famSnap);
          const goal = requireDocFromSnapshot(
            goalSnap,
            parseGoalRecord,
            'goal_not_found',
            `Goal "${input.goalId}" does not exist.`
          );

          const memberRef = firestore.collection(COLLECTIONS.members).doc(goal.kidId);
          const memberSnap = await tx.get(memberRef);
          const member = requireDocFromSnapshot(
            memberSnap,
            parseMemberRecord,
            'member_not_found',
            `Member "${goal.kidId}" does not exist.`
          );
          requireActiveKidMember(member);

          if (goal.archivedAt !== undefined) {
            throw new StoreError('goal_archived', 'Cannot move money out of an archived goal.');
          }
          if (input.amountCents > goal.balanceCents) {
            throw new StoreError(
              'insufficient_goal_balance',
              `Cannot move ${formatCents(input.amountCents)} because "${goal.name}" holds ${formatCents(goal.balanceCents)}.`
            );
          }

          const transferId =
            input.transferId !== undefined
              ? input.transferId.trim()
              : firestore.collection(COLLECTIONS.ledger).doc().id;
          const ledgerIds = makeGoalToVaultTransferLedgerIds(transferId);

          const goalLedgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerIds.goalId);
          const vaultLedgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerIds.vaultId);

          const note = resolveOptionalNote(input.note, `Moved from ${goal.name} to Vault`);

          const goalLedgerEntry: LedgerEntryRecord = {
            id: ledgerIds.goalId,
            kidId: member.id,
            place: 'goal',
            goalId: goal.id,
            amountCents: -input.amountCents,
            kind: 'goal_transfer_out',
            refId: transferId,
            note,
            by: input.by,
            at: input.at
          };
          const vaultLedgerEntry: LedgerEntryRecord = {
            id: ledgerIds.vaultId,
            kidId: member.id,
            place: 'vault',
            amountCents: input.amountCents,
            kind: 'vault_deposit',
            refId: transferId,
            note,
            by: input.by,
            at: input.at
          };

          const updatedGoal: GoalRecord = {
            ...goal,
            balanceCents: goal.balanceCents - input.amountCents
          };
          const updatedMember: MemberRecord = {
            ...member,
            vaultCents: member.vaultCents + input.amountCents
          };

          tx.update(goalRef, { balanceCents: updatedGoal.balanceCents });
          tx.update(memberRef, { vaultCents: updatedMember.vaultCents });
          tx.create(goalLedgerRef, serializeLedgerEntryRecord(goalLedgerEntry));
          tx.create(vaultLedgerRef, serializeLedgerEntryRecord(vaultLedgerEntry));
          bumpFamilyRevision(tx, famRef, family);

          return {
            goal: updatedGoal,
            member: updatedMember,
            goalLedgerEntry,
            vaultLedgerEntry
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'This goal-to-Vault transfer has already been recorded.'
          );
        }
        throw error;
      }
    },

    async payoutGoal(input: PayoutGoalStoreInput): Promise<PayoutGoalStoreResult> {
      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const goalRef = firestore.collection(COLLECTIONS.goals).doc(input.goalId);
          const [famSnap, goalSnap] = await Promise.all([tx.get(famRef), tx.get(goalRef)]);

          const family = requireFamilyFromSnapshot(famSnap);
          const goal = requireDocFromSnapshot(
            goalSnap,
            parseGoalRecord,
            'goal_not_found',
            `Goal "${input.goalId}" does not exist.`
          );

          const memberRef = firestore.collection(COLLECTIONS.members).doc(goal.kidId);
          const memberSnap = await tx.get(memberRef);
          const member = requireDocFromSnapshot(
            memberSnap,
            parseMemberRecord,
            'member_not_found',
            `Member "${goal.kidId}" does not exist.`
          );
          requireActiveKidMember(member);

          if (goal.archivedAt !== undefined) {
            throw new StoreError('goal_archived', 'Archived goals cannot be paid out.');
          }
          if (goal.balanceCents <= 0) {
            throw new StoreError('goal_empty', `"${goal.name}" has no saved money to pay out.`);
          }

          const paidOutCents = goal.balanceCents;
          const payoutId =
            input.payoutId !== undefined
              ? input.payoutId.trim()
              : firestore.collection(COLLECTIONS.ledger).doc().id;
          const ledgerId = makeGoalPayoutLedgerId(payoutId);
          const ledgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerId);
          const note = resolveOptionalNote(input.note, `Paid out ${goal.name}`);

          const ledgerEntry: LedgerEntryRecord = {
            id: ledgerId,
            kidId: member.id,
            place: 'goal',
            goalId: goal.id,
            amountCents: -paidOutCents,
            kind: 'goal_payout',
            refId: payoutId,
            note,
            by: input.by,
            at: input.at
          };

          const updatedGoal: GoalRecord = {
            ...goal,
            balanceCents: 0
          };
          const goalUpdate: Record<string, unknown> = { balanceCents: 0 };
          if (input.archiveAfter === true) {
            updatedGoal.archivedAt = input.at;
            goalUpdate.archivedAt = input.at;
          }

          tx.update(goalRef, goalUpdate);
          tx.create(ledgerRef, serializeLedgerEntryRecord(ledgerEntry));
          bumpFamilyRevision(tx, famRef, family);

          return {
            goal: updatedGoal,
            paidOutCents,
            ledgerEntry
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'This goal payout has already been recorded.'
          );
        }
        throw error;
      }
    },

    async archiveGoal(input: ArchiveGoalStoreInput): Promise<GoalRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const goalRef = firestore.collection(COLLECTIONS.goals).doc(input.goalId);
        const [famSnap, goalSnap] = await Promise.all([tx.get(famRef), tx.get(goalRef)]);

        const family = requireFamilyFromSnapshot(famSnap);
        const goal = requireDocFromSnapshot(
          goalSnap,
          parseGoalRecord,
          'goal_not_found',
          `Goal "${input.goalId}" does not exist.`
        );

        const memberRef = firestore.collection(COLLECTIONS.members).doc(goal.kidId);
        const memberSnap = await tx.get(memberRef);
        const member = requireDocFromSnapshot(
          memberSnap,
          parseMemberRecord,
          'member_not_found',
          `Member "${goal.kidId}" does not exist.`
        );
        requireActiveKidMember(member);

        if (goal.archivedAt !== undefined) {
          throw new StoreError('goal_archived', `"${goal.name}" is already archived.`);
        }

        const updatedGoal: GoalRecord = {
          ...goal,
          archivedAt: input.archivedAt
        };

        tx.update(goalRef, { archivedAt: input.archivedAt });
        bumpFamilyRevision(tx, famRef, family);

        return updatedGoal;
      });
    }
  };
}
