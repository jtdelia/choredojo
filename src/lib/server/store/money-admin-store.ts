import { randomUUID } from 'node:crypto';
import {
  formatCents,
  makeParentAdjustmentLedgerId,
  makeVaultPayoutLedgerId,
  makeVaultReleaseInLedgerId,
  makeVaultReleaseOutLedgerId,
  validateKidMoneyRulesInput,
  validateManualAdjustmentInput,
  validateVaultActionInput
} from '$lib/server/domain';
import { parseMemberRecord, serializeLedgerEntryRecord } from './codecs';
import {
  bumpFamilyRevision,
  isAlreadyExistsError,
  requireDocFromSnapshot,
  requireFamilyFromSnapshot,
  runFamilyTransaction,
  type StoreContext
} from './context';
import {
  COLLECTIONS,
  StoreError,
  type ApplyManualAdjustmentInput,
  type ApplyManualAdjustmentResult,
  type FamilyStore,
  type LedgerEntryRecord,
  type MemberRecord,
  type PayoutVaultInput,
  type PayoutVaultResult,
  type ReleaseVaultToSpendableInput,
  type ReleaseVaultToSpendableResult,
  type UpdateKidMoneyRulesInput
} from './types';

export type MoneyAdminStoreMethods = Pick<
  FamilyStore,
  'updateKidMoneyRules' | 'releaseVaultToSpendable' | 'payoutVault' | 'applyManualAdjustment'
>;

function requireActiveKidMember(member: MemberRecord): void {
  if (member.role !== 'kid') {
    throw new StoreError('member_not_kid', `Member "${member.id}" is not a Kid.`);
  }
  if (member.archivedAt !== undefined) {
    throw new StoreError(
      'member_archived',
      `Kid "${member.name}" is archived and cannot be updated.`
    );
  }
}

function resolveOperationId(operationId?: string): string {
  const trimmed = typeof operationId === 'string' ? operationId.trim() : '';
  return trimmed.length > 0 ? trimmed : randomUUID();
}

export function createMoneyAdminStore(ctx: StoreContext): MoneyAdminStoreMethods {
  return {
    async updateKidMoneyRules(input: UpdateKidMoneyRulesInput): Promise<MemberRecord> {
      const validated = validateKidMoneyRulesInput({
        vaultPct: input.vaultPct,
        minCashoutCents: input.minCashoutCents,
        allowNegative: input.allowNegative
      });

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const memberRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
        const [famSnap, memberSnap] = await Promise.all([tx.get(famRef), tx.get(memberRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          memberSnap,
          parseMemberRecord,
          'member_not_found',
          `Member "${input.kidId}" does not exist.`
        );
        requireActiveKidMember(existing);

        const updated: MemberRecord = {
          ...existing,
          vaultPct: validated.vaultPct,
          minCashoutCents: validated.minCashoutCents,
          allowNegative: validated.allowNegative
        };

        tx.update(memberRef, {
          vaultPct: updated.vaultPct,
          minCashoutCents: updated.minCashoutCents,
          allowNegative: updated.allowNegative
        });
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async releaseVaultToSpendable(
      input: ReleaseVaultToSpendableInput
    ): Promise<ReleaseVaultToSpendableResult> {
      const validated = validateVaultActionInput({
        amountCents: input.amountCents,
        note: input.note
      });
      const operationId = resolveOperationId(input.operationId);

      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const memberRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
          const [famSnap, memberSnap] = await Promise.all([tx.get(famRef), tx.get(memberRef)]);
          const family = requireFamilyFromSnapshot(famSnap);
          const member = requireDocFromSnapshot(
            memberSnap,
            parseMemberRecord,
            'member_not_found',
            `Member "${input.kidId}" does not exist.`
          );
          requireActiveKidMember(member);

          if (validated.amountCents > member.vaultCents) {
            throw new StoreError(
              'insufficient_vault_balance',
              `Cannot release ${formatCents(validated.amountCents)} because ${member.name}'s Vault holds ${formatCents(member.vaultCents)}.`
            );
          }

          const vaultOutId = makeVaultReleaseOutLedgerId(operationId);
          const spendableInId = makeVaultReleaseInLedgerId(operationId);
          const vaultOutRef = firestore.collection(COLLECTIONS.ledger).doc(vaultOutId);
          const spendableInRef = firestore.collection(COLLECTIONS.ledger).doc(spendableInId);

          const vaultOutEntry: LedgerEntryRecord = {
            id: vaultOutId,
            kidId: member.id,
            place: 'vault',
            amountCents: -validated.amountCents,
            kind: 'vault_release',
            refId: operationId,
            by: input.by,
            at: input.at
          };
          const spendableInEntry: LedgerEntryRecord = {
            id: spendableInId,
            kidId: member.id,
            place: 'spendable',
            amountCents: validated.amountCents,
            kind: 'vault_release',
            refId: operationId,
            by: input.by,
            at: input.at
          };
          if (validated.note !== undefined) {
            vaultOutEntry.note = validated.note;
            spendableInEntry.note = validated.note;
          }

          const updatedMember: MemberRecord = {
            ...member,
            vaultCents: member.vaultCents - validated.amountCents,
            spendableCents: member.spendableCents + validated.amountCents
          };

          // Paired tx.create() on deterministic ledger keys enforces idempotency.
          tx.create(vaultOutRef, serializeLedgerEntryRecord(vaultOutEntry));
          tx.create(spendableInRef, serializeLedgerEntryRecord(spendableInEntry));
          tx.update(memberRef, {
            vaultCents: updatedMember.vaultCents,
            spendableCents: updatedMember.spendableCents
          });
          bumpFamilyRevision(tx, famRef, family);

          return {
            member: updatedMember,
            vaultOutEntry,
            spendableInEntry
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'A ledger entry already exists for this Vault release.'
          );
        }
        throw error;
      }
    },

    async payoutVault(input: PayoutVaultInput): Promise<PayoutVaultResult> {
      const validated = validateVaultActionInput({
        amountCents: input.amountCents,
        note: input.note
      });
      const operationId = resolveOperationId(input.operationId);

      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const memberRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
          const [famSnap, memberSnap] = await Promise.all([tx.get(famRef), tx.get(memberRef)]);
          const family = requireFamilyFromSnapshot(famSnap);
          const member = requireDocFromSnapshot(
            memberSnap,
            parseMemberRecord,
            'member_not_found',
            `Member "${input.kidId}" does not exist.`
          );
          requireActiveKidMember(member);

          if (validated.amountCents > member.vaultCents) {
            throw new StoreError(
              'insufficient_vault_balance',
              `Cannot pay out ${formatCents(validated.amountCents)} because ${member.name}'s Vault holds ${formatCents(member.vaultCents)}.`
            );
          }

          const ledgerId = makeVaultPayoutLedgerId(operationId);
          const ledgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerId);
          const ledgerEntry: LedgerEntryRecord = {
            id: ledgerId,
            kidId: member.id,
            place: 'vault',
            amountCents: -validated.amountCents,
            kind: 'vault_payout',
            refId: operationId,
            by: input.by,
            at: input.at
          };
          if (validated.note !== undefined) {
            ledgerEntry.note = validated.note;
          }

          const updatedMember: MemberRecord = {
            ...member,
            vaultCents: member.vaultCents - validated.amountCents
          };

          tx.create(ledgerRef, serializeLedgerEntryRecord(ledgerEntry));
          tx.update(memberRef, {
            vaultCents: updatedMember.vaultCents
          });
          bumpFamilyRevision(tx, famRef, family);

          return {
            member: updatedMember,
            ledgerEntry
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'A ledger entry already exists for this Vault pay-out.'
          );
        }
        throw error;
      }
    },

    async applyManualAdjustment(
      input: ApplyManualAdjustmentInput
    ): Promise<ApplyManualAdjustmentResult> {
      const validated = validateManualAdjustmentInput({
        direction: input.direction,
        amountCents: input.amountCents,
        note: input.note
      });
      const operationId = resolveOperationId(input.operationId);

      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const memberRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
          const [famSnap, memberSnap] = await Promise.all([tx.get(famRef), tx.get(memberRef)]);
          const family = requireFamilyFromSnapshot(famSnap);
          const member = requireDocFromSnapshot(
            memberSnap,
            parseMemberRecord,
            'member_not_found',
            `Member "${input.kidId}" does not exist.`
          );
          requireActiveKidMember(member);

          const nextSpendableCents = member.spendableCents + validated.signedAmountCents;
          if (validated.direction === 'debit' && !member.allowNegative && nextSpendableCents < 0) {
            throw new StoreError(
              'negative_balance_not_allowed',
              `Cannot debit ${formatCents(validated.amountCents)} because ${member.name}'s spendable balance is ${formatCents(member.spendableCents)} and Allow negative balance is off.`
            );
          }

          const ledgerId = makeParentAdjustmentLedgerId(operationId);
          const ledgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerId);
          const ledgerEntry: LedgerEntryRecord = {
            id: ledgerId,
            kidId: member.id,
            place: 'spendable',
            amountCents: validated.signedAmountCents,
            kind: 'parent_adjustment',
            refId: operationId,
            note: validated.note,
            by: input.by,
            at: input.at
          };

          const updatedMember: MemberRecord = {
            ...member,
            spendableCents: nextSpendableCents
          };

          tx.create(ledgerRef, serializeLedgerEntryRecord(ledgerEntry));
          tx.update(memberRef, {
            spendableCents: updatedMember.spendableCents
          });
          bumpFamilyRevision(tx, famRef, family);

          return {
            member: updatedMember,
            ledgerEntry
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'A ledger entry already exists for this adjustment.'
          );
        }
        throw error;
      }
    }
  };
}
