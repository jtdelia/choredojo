import {
  assertCents,
  computeCashoutVaultSplit,
  computeKidAvailableCents,
  formatCents,
  makeCashoutSpendableLedgerId,
  makeCashoutVaultLedgerId
} from '$lib/server/domain';
import {
  parseCashoutRecord,
  parseMemberRecord,
  serializeCashoutRecord,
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
  type ApproveCashoutInput,
  type ApproveCashoutResult,
  type CashoutRecord,
  type DenyCashoutInput,
  type FamilyStore,
  type LedgerEntryRecord,
  type ListCashoutsOptions,
  type MemberRecord,
  type RequestCashoutInput
} from './types';

export type CashoutStoreMethods = Pick<
  FamilyStore,
  'getCashout' | 'listCashouts' | 'requestCashout' | 'approveCashout' | 'denyCashout'
>;

export function createCashoutStore(ctx: StoreContext): CashoutStoreMethods {
  return {
    async getCashout(cashoutId: string): Promise<CashoutRecord | null> {
      return readOptionalDoc(
        ctx.resolveDb().collection(COLLECTIONS.cashouts).doc(cashoutId),
        parseCashoutRecord
      );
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
    },

    async requestCashout(input: RequestCashoutInput): Promise<CashoutRecord> {
      assertCents(input.amountCents);
      if (input.amountCents <= 0) {
        throw new RangeError(
          `Cash-out amount must be a positive integer of cents, got ${input.amountCents}.`
        );
      }

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const kidRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
        const kidCashoutsQuery = firestore
          .collection(COLLECTIONS.cashouts)
          .where('kidId', '==', input.kidId);
        const cashoutRef = input.id
          ? firestore.collection(COLLECTIONS.cashouts).doc(input.id)
          : firestore.collection(COLLECTIONS.cashouts).doc();

        const [famSnap, kidSnap, kidCashoutsSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(kidRef),
          tx.get(kidCashoutsQuery)
        ]);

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

        if (input.amountCents < kid.minCashoutCents) {
          throw new StoreError(
            'cashout_below_minimum',
            `Cash-out must be at least ${formatCents(kid.minCashoutCents)}.`
          );
        }

        const pendingAmounts = kidCashoutsSnap.docs
          .map((doc) => parseCashoutRecord(doc.id, doc.data()))
          .filter((record) => record.status === 'pending')
          .map((record) => record.amountCents);
        const availableCents = computeKidAvailableCents(kid.spendableCents, pendingAmounts);

        // Spec §3.6: Cash-outs can never exceed Available, even when Allow negative is enabled.
        if (input.amountCents > availableCents) {
          throw new StoreError(
            'cashout_exceeds_available',
            `Cash-out cannot exceed your available ${formatCents(Math.max(0, availableCents))}.`
          );
        }

        const { vaultShareCents } = computeCashoutVaultSplit(input.amountCents, kid.vaultPct);
        const record: CashoutRecord = {
          id: cashoutRef.id,
          kidId: kid.id,
          amountCents: input.amountCents,
          vaultShareCents,
          status: 'pending',
          createdAt: input.createdAt
        };

        tx.set(cashoutRef, serializeCashoutRecord(record));
        bumpFamilyRevision(tx, famRef, family);
        return record;
      });
    },

    async approveCashout(input: ApproveCashoutInput): Promise<ApproveCashoutResult> {
      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const cashoutRef = firestore.collection(COLLECTIONS.cashouts).doc(input.cashoutId);
          const [famSnap, cashoutSnap] = await Promise.all([tx.get(famRef), tx.get(cashoutRef)]);
          const family = requireFamilyFromSnapshot(famSnap);
          const existing = requireDocFromSnapshot(
            cashoutSnap,
            parseCashoutRecord,
            'cashout_not_found',
            `Cash-out "${input.cashoutId}" does not exist.`
          );

          if (existing.status !== 'pending') {
            throw new StoreError('cashout_not_pending', 'Only pending cash-outs can be approved.');
          }

          if (existing.vaultShareCents < 0 || existing.vaultShareCents > existing.amountCents) {
            throw new StoreError(
              'invalid_document',
              `Invalid cashouts/${existing.id}: "vaultShareCents" cannot exceed "amountCents".`
            );
          }

          const memberRef = firestore.collection(COLLECTIONS.members).doc(existing.kidId);
          const memberSnap = await tx.get(memberRef);
          const member = requireDocFromSnapshot(
            memberSnap,
            parseMemberRecord,
            'member_not_found',
            `Member "${existing.kidId}" does not exist.`
          );
          if (member.role !== 'kid') {
            throw new StoreError('member_not_kid', `Member "${existing.kidId}" is not a Kid.`);
          }
          if (member.spendableCents < existing.amountCents) {
            throw new StoreError(
              'cashout_exceeds_available',
              `Cash-out exceeds spendable balance (${formatCents(Math.max(0, member.spendableCents))}).`
            );
          }

          const kidCashCents = existing.amountCents - existing.vaultShareCents;
          const updatedCashout: CashoutRecord = {
            ...existing,
            status: 'approved',
            decidedAt: input.decidedAt,
            decidedBy: input.decidedBy
          };

          const spendableLedgerId = makeCashoutSpendableLedgerId(existing.id);
          const spendableLedgerRef = firestore
            .collection(COLLECTIONS.ledger)
            .doc(spendableLedgerId);
          const spendableLedgerEntry: LedgerEntryRecord = {
            id: spendableLedgerId,
            kidId: existing.kidId,
            place: 'spendable',
            amountCents: -existing.amountCents,
            kind: 'cashout',
            refId: existing.id,
            note:
              existing.vaultShareCents > 0
                ? `Cash-out (${formatCents(kidCashCents)} cash, ${formatCents(existing.vaultShareCents)} Vault)`
                : `Cash-out (${formatCents(kidCashCents)} cash)`,
            by: input.decidedBy,
            at: input.decidedAt
          };

          let vaultLedgerEntry: LedgerEntryRecord | null = null;
          let vaultLedgerRef = null;
          if (existing.vaultShareCents > 0) {
            const vaultLedgerId = makeCashoutVaultLedgerId(existing.id);
            vaultLedgerRef = firestore.collection(COLLECTIONS.ledger).doc(vaultLedgerId);
            vaultLedgerEntry = {
              id: vaultLedgerId,
              kidId: existing.kidId,
              place: 'vault',
              amountCents: existing.vaultShareCents,
              kind: 'vault_deposit',
              refId: existing.id,
              note: 'Vault share from cash-out',
              by: input.decidedBy,
              at: input.decidedAt
            };
          }

          const updatedMember: MemberRecord = {
            ...member,
            spendableCents: member.spendableCents - existing.amountCents,
            vaultCents: member.vaultCents + existing.vaultShareCents
          };

          // Strict tx.create() on deterministic ledger keys guarantees idempotency against double payment.
          tx.create(spendableLedgerRef, serializeLedgerEntryRecord(spendableLedgerEntry));
          if (vaultLedgerRef && vaultLedgerEntry) {
            tx.create(vaultLedgerRef, serializeLedgerEntryRecord(vaultLedgerEntry));
          }
          tx.set(cashoutRef, serializeCashoutRecord(updatedCashout));
          tx.update(memberRef, {
            spendableCents: updatedMember.spendableCents,
            vaultCents: updatedMember.vaultCents
          });
          bumpFamilyRevision(tx, famRef, family);

          return {
            cashout: updatedCashout,
            kidCashCents,
            spendableLedgerEntry,
            vaultLedgerEntry,
            member: updatedMember
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'A ledger entry already exists for this cash-out.'
          );
        }
        throw error;
      }
    },

    async denyCashout(input: DenyCashoutInput): Promise<CashoutRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const cashoutRef = firestore.collection(COLLECTIONS.cashouts).doc(input.cashoutId);
        const [famSnap, cashoutSnap] = await Promise.all([tx.get(famRef), tx.get(cashoutRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          cashoutSnap,
          parseCashoutRecord,
          'cashout_not_found',
          `Cash-out "${input.cashoutId}" does not exist.`
        );

        if (existing.status !== 'pending') {
          throw new StoreError('cashout_not_pending', 'Only pending cash-outs can be denied.');
        }

        const updated: CashoutRecord = {
          ...existing,
          status: 'denied',
          decidedAt: input.decidedAt,
          decidedBy: input.decidedBy
        };

        tx.set(cashoutRef, serializeCashoutRecord(updated));
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    }
  };
}
