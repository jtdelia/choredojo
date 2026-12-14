import {
  assertCents,
  computeKidTotalBalanceCents,
  makeRequestLedgerId,
  REQUEST_AMOUNT_MAX_CENTS,
  REQUEST_AMOUNT_MIN_CENTS,
  type RequestStatus
} from '$lib/server/domain';
import {
  parseGoalRecord,
  parseMemberRecord,
  parseRequestRecord,
  serializeCelebrationRecord,
  serializeChoreRecord,
  serializeLedgerEntryRecord,
  serializeRequestRecord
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
  type ApproveDidRequestInput,
  type ApproveDidRequestResult,
  type CancelRequestInput,
  type CelebrationRecord,
  type ChoreRecord,
  type ConvertWantRequestToChoreInput,
  type ConvertWantRequestToChoreResult,
  type CreateRequestInput,
  type FamilyStore,
  type LedgerEntryRecord,
  type MemberRecord,
  type RejectRequestInput,
  type RequestRecord
} from './types';

export type RequestStoreMethods = Pick<
  FamilyStore,
  | 'createRequest'
  | 'getRequest'
  | 'listPendingRequests'
  | 'listRequestsForKid'
  | 'cancelRequest'
  | 'rejectRequest'
  | 'approveDidRequest'
  | 'convertWantRequestToChore'
>;

export function createRequestStore(ctx: StoreContext): RequestStoreMethods {
  return {
    async createRequest(input: CreateRequestInput): Promise<RequestRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const kidRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
        const requestRef = input.id
          ? firestore.collection(COLLECTIONS.requests).doc(input.id)
          : firestore.collection(COLLECTIONS.requests).doc();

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

        const record: RequestRecord = {
          id: requestRef.id,
          kidId: kid.id,
          kind: input.kind,
          name: input.name,
          icon: input.icon,
          amountCents: input.amountCents,
          status: 'pending',
          createdAt: input.createdAt
        };

        tx.set(requestRef, serializeRequestRecord(record));
        bumpFamilyRevision(tx, famRef, family);
        return record;
      });
    },

    async getRequest(requestId: string): Promise<RequestRecord | null> {
      return readOptionalDoc(
        ctx.resolveDb().collection(COLLECTIONS.requests).doc(requestId),
        parseRequestRecord
      );
    },

    async listPendingRequests(options: { kidId?: string } = {}): Promise<RequestRecord[]> {
      const snap = await ctx
        .resolveDb()
        .collection(COLLECTIONS.requests)
        .where('status', '==', 'pending')
        .get();
      let items = snap.docs.map((doc) => parseRequestRecord(doc.id, doc.data()));
      if (options.kidId !== undefined) {
        items = items.filter((item) => item.kidId === options.kidId);
      }
      return items.sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
      );
    },

    async listRequestsForKid(
      kidId: string,
      options: { status?: RequestStatus } = {}
    ): Promise<RequestRecord[]> {
      const snap = await ctx
        .resolveDb()
        .collection(COLLECTIONS.requests)
        .where('kidId', '==', kidId)
        .get();
      let items = snap.docs.map((doc) => parseRequestRecord(doc.id, doc.data()));
      if (options.status !== undefined) {
        items = items.filter((item) => item.status === options.status);
      }
      return items.sort(
        (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
      );
    },

    async cancelRequest(input: CancelRequestInput): Promise<RequestRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const requestRef = firestore.collection(COLLECTIONS.requests).doc(input.requestId);
        const [famSnap, reqSnap] = await Promise.all([tx.get(famRef), tx.get(requestRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          reqSnap,
          parseRequestRecord,
          'request_not_found',
          `Request "${input.requestId}" does not exist.`
        );
        if (existing.kidId !== input.kidId) {
          throw new StoreError(
            'request_not_owner',
            'Only the kid who created this request can cancel it.'
          );
        }
        if (existing.status !== 'pending') {
          throw new StoreError('request_not_pending', 'Only pending requests can be cancelled.');
        }

        const updated: RequestRecord = {
          ...existing,
          status: 'cancelled',
          decidedAt: input.decidedAt,
          decidedBy: input.kidId
        };

        tx.set(requestRef, serializeRequestRecord(updated));
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async rejectRequest(input: RejectRequestInput): Promise<RequestRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const requestRef = firestore.collection(COLLECTIONS.requests).doc(input.requestId);
        const [famSnap, reqSnap] = await Promise.all([tx.get(famRef), tx.get(requestRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          reqSnap,
          parseRequestRecord,
          'request_not_found',
          `Request "${input.requestId}" does not exist.`
        );
        if (existing.status !== 'pending') {
          throw new StoreError('request_not_pending', 'Only pending requests can be rejected.');
        }

        const updated: RequestRecord = {
          ...existing,
          status: 'rejected',
          decidedAt: input.decidedAt,
          decidedBy: input.decidedBy
        };

        tx.set(requestRef, serializeRequestRecord(updated));
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async approveDidRequest(input: ApproveDidRequestInput): Promise<ApproveDidRequestResult> {
      try {
        return await runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
          const requestRef = firestore.collection(COLLECTIONS.requests).doc(input.requestId);
          const [famSnap, reqSnap] = await Promise.all([tx.get(famRef), tx.get(requestRef)]);
          const family = requireFamilyFromSnapshot(famSnap);
          const existing = requireDocFromSnapshot(
            reqSnap,
            parseRequestRecord,
            'request_not_found',
            `Request "${input.requestId}" does not exist.`
          );
          if (existing.kind !== 'did') {
            throw new StoreError(
              'request_wrong_kind',
              'Only "Already did it" requests can be approved and paid directly.'
            );
          }
          if (existing.status !== 'pending') {
            throw new StoreError('request_not_pending', 'Only pending requests can be approved.');
          }

          const finalAmountCents = input.approvedAmountCents ?? existing.amountCents;
          assertCents(finalAmountCents);
          if (
            finalAmountCents < REQUEST_AMOUNT_MIN_CENTS ||
            finalAmountCents > REQUEST_AMOUNT_MAX_CENTS
          ) {
            throw new RangeError(
              `Approved amount must be between ${REQUEST_AMOUNT_MIN_CENTS} and ${REQUEST_AMOUNT_MAX_CENTS} cents.`
            );
          }

          const memberRef = firestore.collection(COLLECTIONS.members).doc(existing.kidId);
          const goalsQuery = firestore
            .collection(COLLECTIONS.goals)
            .where('kidId', '==', existing.kidId);

          const [memberSnap, goalsSnap] = await Promise.all([
            tx.get(memberRef),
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

          const goalBalances = goalsSnap.docs.map(
            (doc) => parseGoalRecord(doc.id, doc.data()).balanceCents
          );
          const oldBalanceCents = computeKidTotalBalanceCents(
            member.spendableCents,
            member.vaultCents,
            goalBalances
          );
          const newBalanceCents = oldBalanceCents + finalAmountCents;

          const updatedRequest: RequestRecord = {
            ...existing,
            status: 'approved',
            decidedAt: input.decidedAt,
            decidedBy: input.decidedBy,
            approvedAmountCents: finalAmountCents
          };

          const ledgerId = makeRequestLedgerId(existing.id);
          const ledgerRef = firestore.collection(COLLECTIONS.ledger).doc(ledgerId);
          const ledgerEntry: LedgerEntryRecord = {
            id: ledgerId,
            kidId: existing.kidId,
            place: 'spendable',
            amountCents: finalAmountCents,
            kind: 'request_reward',
            refId: existing.id,
            note: existing.name,
            by: input.decidedBy,
            at: input.decidedAt
          };

          const updatedMember: MemberRecord = {
            ...member,
            spendableCents: member.spendableCents + finalAmountCents
          };

          const celebrationRef = input.celebrationId
            ? firestore.collection(COLLECTIONS.celebrations).doc(input.celebrationId)
            : firestore.collection(COLLECTIONS.celebrations).doc();
          const celebration: CelebrationRecord = {
            id: celebrationRef.id,
            kidId: existing.kidId,
            kind: 'approval',
            payload: {
              source: 'request',
              refId: existing.id,
              title: existing.name,
              amountCents: finalAmountCents,
              oldBalanceCents,
              newBalanceCents
            },
            createdAt: input.decidedAt
          };

          // Strict tx.create() on deterministic ledger key enforces idempotency against double payment.
          tx.create(ledgerRef, serializeLedgerEntryRecord(ledgerEntry));
          tx.set(requestRef, serializeRequestRecord(updatedRequest));
          tx.update(memberRef, { spendableCents: updatedMember.spendableCents });
          tx.set(celebrationRef, serializeCelebrationRecord(celebration));
          bumpFamilyRevision(tx, famRef, family);

          return {
            request: updatedRequest,
            ledgerEntry,
            celebration,
            member: updatedMember
          };
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError(
            'ledger_entry_already_exists',
            'A ledger entry already exists for this request.'
          );
        }
        throw error;
      }
    },

    async convertWantRequestToChore(
      input: ConvertWantRequestToChoreInput
    ): Promise<ConvertWantRequestToChoreResult> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const requestRef = firestore.collection(COLLECTIONS.requests).doc(input.requestId);
        const choreRef = input.chore.id
          ? firestore.collection(COLLECTIONS.chores).doc(input.chore.id)
          : firestore.collection(COLLECTIONS.chores).doc();

        const [famSnap, reqSnap] = await Promise.all([tx.get(famRef), tx.get(requestRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          reqSnap,
          parseRequestRecord,
          'request_not_found',
          `Request "${input.requestId}" does not exist.`
        );
        if (existing.kind !== 'want') {
          throw new StoreError(
            'request_wrong_kind',
            'Only "Want to do it" requests can be converted into a chore.'
          );
        }
        if (existing.status !== 'pending') {
          throw new StoreError('request_not_pending', 'Only pending requests can be converted.');
        }

        const chore: ChoreRecord = {
          id: choreRef.id,
          name: input.chore.name,
          icon: input.chore.icon,
          rewardCents: input.chore.rewardCents,
          enabled: input.chore.enabled,
          mode: input.chore.mode,
          kidIds: [...input.chore.kidIds],
          repeat: input.chore.repeat,
          days: [...input.chore.days]
        };
        if (input.chore.startsOn !== undefined) chore.startsOn = input.chore.startsOn;
        if (input.chore.endsOn !== undefined) chore.endsOn = input.chore.endsOn;
        if (input.chore.onceOn !== undefined) chore.onceOn = input.chore.onceOn;
        if (input.chore.penaltyCents !== undefined) chore.penaltyCents = input.chore.penaltyCents;
        if (input.chore.pendingAssignment !== undefined) {
          chore.pendingAssignment = {
            effectiveFrom: input.chore.pendingAssignment.effectiveFrom,
            mode: input.chore.pendingAssignment.mode,
            kidIds: [...input.chore.pendingAssignment.kidIds]
          };
        }

        const updatedRequest: RequestRecord = {
          ...existing,
          status: 'approved',
          decidedAt: input.decidedAt,
          decidedBy: input.decidedBy,
          createdChoreId: chore.id
        };

        tx.set(choreRef, serializeChoreRecord(chore));
        tx.set(requestRef, serializeRequestRecord(updatedRequest));
        bumpFamilyRevision(tx, famRef, family);

        return {
          request: updatedRequest,
          chore
        };
      });
    }
  };
}
