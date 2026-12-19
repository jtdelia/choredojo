import { FieldPath, FieldValue, type DocumentReference } from 'firebase-admin/firestore';
import {
  getPinLockoutStatus,
  isSessionExpired,
  MAX_HABITS_PER_KID,
  normalizeEmail,
  recordFailedPinAttempt,
  resetPinLockout,
  type ChoreMode,
  type PendingChoreAssignment,
  type PinLockoutState
} from '$lib/server/domain';
import {
  buildNewMemberRecord,
  normalizeMemberAllowance,
  parseChoreRecord,
  parseMemberRecord,
  parseSessionRecord,
  pickUnusedAccentColorFromMembers,
  serializeMemberRecord,
  serializeSessionRecord
} from './codecs';
import {
  assertNever,
  bumpFamilyRevision,
  bumpFamilyRevisionInBatch,
  MAX_BATCH_OPERATIONS,
  prefixUpperBound,
  readOptionalDoc,
  readRequiredFamily,
  requireDocFromSnapshot,
  requireFamilyFromSnapshot,
  runFamilyTransaction,
  sha256Hex,
  type BatchMutation,
  type StoreContext
} from './context';
import {
  COLLECTIONS,
  StoreError,
  type ChoreRecord,
  type CompletePinSwitchInput,
  type CompletePinSwitchResult,
  type CreateMemberInput,
  type FamilyStore,
  type GetOrCreateParentInput,
  type MemberRecord,
  type SessionRecord,
  type UpdateMemberPatch
} from './types';

export type MemberStoreMethods = Pick<
  FamilyStore,
  | 'getMember'
  | 'getMemberByEmail'
  | 'listMembers'
  | 'createMember'
  | 'getOrCreateParentByEmail'
  | 'updateMember'
  | 'updateMemberPinLockout'
  | 'recordMemberPinFailure'
  | 'completeProfileSwitchWithPin'
  | 'archiveKid'
  | 'permanentlyDeleteArchivedKid'
>;

export function createMemberStore(ctx: StoreContext): MemberStoreMethods {
  return {
    async getMember(memberId: string): Promise<MemberRecord | null> {
      return readOptionalDoc(
        ctx.resolveDb().collection(COLLECTIONS.members).doc(memberId),
        parseMemberRecord
      );
    },

    async getMemberByEmail(email: string): Promise<MemberRecord | null> {
      const normalized = normalizeEmail(email);
      if (normalized.length === 0) {
        return null;
      }
      const snap = await ctx
        .resolveDb()
        .collection(COLLECTIONS.members)
        .where('email', '==', normalized)
        .limit(1)
        .get();
      if (snap.empty) {
        return null;
      }
      const doc = snap.docs[0];
      return parseMemberRecord(doc.id, doc.data());
    },

    async listMembers(options: { includeArchived?: boolean } = {}): Promise<MemberRecord[]> {
      const includeArchived = options.includeArchived ?? true;
      const snap = await ctx.resolveDb().collection(COLLECTIONS.members).get();
      const members = snap.docs.map((doc) => parseMemberRecord(doc.id, doc.data()));
      return includeArchived
        ? members
        : members.filter((member) => member.archivedAt === undefined);
    },

    async createMember(input: CreateMemberInput): Promise<MemberRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const memberRef = input.id
          ? firestore.collection(COLLECTIONS.members).doc(input.id)
          : firestore.collection(COLLECTIONS.members).doc();
        const family = await readRequiredFamily(tx, famRef);
        const member = buildNewMemberRecord(memberRef.id, input);

        tx.set(memberRef, serializeMemberRecord(member));
        bumpFamilyRevision(tx, famRef, family);
        return member;
      });
    },

    async getOrCreateParentByEmail(input: GetOrCreateParentInput): Promise<MemberRecord> {
      const normalized = normalizeEmail(input.email);

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const membersCollection = firestore.collection(COLLECTIONS.members);
        const deterministicRef = membersCollection.doc(
          `parent_${sha256Hex(normalized).slice(0, 24)}`
        );

        const [famSnap, deterministicSnap, membersSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(deterministicRef),
          tx.get(membersCollection)
        ]);

        const family = requireFamilyFromSnapshot(famSnap);

        if (deterministicSnap.exists && deterministicSnap.data()) {
          const existing = parseMemberRecord(deterministicSnap.id, deterministicSnap.data()!);
          if (existing.role !== 'parent') {
            throw new StoreError(
              'member_email_conflict',
              'Email address is already associated with a non-parent profile.'
            );
          }
          return existing;
        }

        const existingMembers = membersSnap.docs.map((doc) =>
          parseMemberRecord(doc.id, doc.data())
        );
        const byEmail = existingMembers.find((member) => member.email === normalized);
        if (byEmail) {
          if (byEmail.role !== 'parent') {
            throw new StoreError(
              'member_email_conflict',
              'Email address is already associated with a non-parent profile.'
            );
          }
          return byEmail;
        }

        const created = buildNewMemberRecord(deterministicRef.id, {
          role: 'parent',
          name: input.name,
          email: normalized,
          color: pickUnusedAccentColorFromMembers(existingMembers),
          avatar: input.avatar,
          pinHash: '',
          createdAt: input.createdAt
        });

        tx.set(deterministicRef, serializeMemberRecord(created));
        bumpFamilyRevision(tx, famRef, family);
        return created;
      });
    },

    async updateMember(memberId: string, patch: UpdateMemberPatch): Promise<MemberRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const memberRef = firestore.collection(COLLECTIONS.members).doc(memberId);
        const [famSnap, memberSnap] = await Promise.all([tx.get(famRef), tx.get(memberRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          memberSnap,
          parseMemberRecord,
          'member_not_found',
          `Member "${memberId}" does not exist.`
        );
        const updated: MemberRecord = { ...existing };

        if (patch.name !== undefined) updated.name = patch.name;
        if (patch.age === null) {
          delete updated.age;
        } else if (patch.age !== undefined) {
          updated.age = patch.age;
        }
        if (patch.color !== undefined) updated.color = patch.color;
        if (patch.avatar !== undefined) updated.avatar = patch.avatar;
        if (patch.email === null) {
          delete updated.email;
        } else if (patch.email !== undefined) {
          updated.email = normalizeEmail(patch.email);
        }
        if (patch.pinHash !== undefined) updated.pinHash = patch.pinHash;
        if (patch.pinFails !== undefined) updated.pinFails = patch.pinFails;
        if (patch.pinLockedUntil !== undefined) updated.pinLockedUntil = patch.pinLockedUntil;
        if (patch.pinLockedPermanent !== undefined) {
          updated.pinLockedPermanent = patch.pinLockedPermanent;
        }
        if (patch.celebrationsOn !== undefined) updated.celebrationsOn = patch.celebrationsOn;
        if (patch.archivedAt === null) {
          delete updated.archivedAt;
        } else if (patch.archivedAt !== undefined) {
          updated.archivedAt = patch.archivedAt;
        }
        if (patch.allowance !== undefined) {
          updated.allowance = normalizeMemberAllowance(patch.allowance);
        }
        if (patch.vaultPct !== undefined) updated.vaultPct = patch.vaultPct;
        if (patch.minCashoutCents !== undefined) updated.minCashoutCents = patch.minCashoutCents;
        if (patch.allowNegative !== undefined) updated.allowNegative = patch.allowNegative;
        if (patch.habitIds !== undefined) {
          if (patch.habitIds.length > MAX_HABITS_PER_KID) {
            throw new StoreError(
              'habit_limit_exceeded',
              `A kid can have at most ${MAX_HABITS_PER_KID} habits.`
            );
          }
          updated.habitIds = [...patch.habitIds];
        }

        tx.set(memberRef, serializeMemberRecord(updated));
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async updateMemberPinLockout(
      memberId: string,
      lockout: PinLockoutState
    ): Promise<MemberRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const memberRef = firestore.collection(COLLECTIONS.members).doc(memberId);
        const [famSnap, memberSnap] = await Promise.all([tx.get(famRef), tx.get(memberRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          memberSnap,
          parseMemberRecord,
          'member_not_found',
          `Member "${memberId}" does not exist.`
        );
        const updated: MemberRecord = {
          ...existing,
          pinFails: lockout.pinFails,
          pinLockedUntil: lockout.pinLockedUntil,
          pinLockedPermanent: lockout.pinLockedPermanent
        };

        tx.update(memberRef, {
          pinFails: updated.pinFails,
          pinLockedUntil: updated.pinLockedUntil,
          pinLockedPermanent: updated.pinLockedPermanent
        });
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async recordMemberPinFailure(memberId: string, nowIso: string): Promise<MemberRecord> {
      const now = new Date(nowIso);

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const memberRef = firestore.collection(COLLECTIONS.members).doc(memberId);
        const [famSnap, memberSnap] = await Promise.all([tx.get(famRef), tx.get(memberRef)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          memberSnap,
          parseMemberRecord,
          'member_not_found',
          `Member "${memberId}" does not exist.`
        );
        const currentState: PinLockoutState = {
          pinFails: existing.pinFails,
          pinLockedUntil: existing.pinLockedUntil,
          pinLockedPermanent: existing.pinLockedPermanent
        };

        // If a concurrent request already triggered a lockout, preserve it without clearing or undercounting.
        if (getPinLockoutStatus(currentState, now).locked) {
          return existing;
        }

        const nextLockout = recordFailedPinAttempt(currentState, now);
        const updated: MemberRecord = {
          ...existing,
          pinFails: nextLockout.pinFails,
          pinLockedUntil: nextLockout.pinLockedUntil,
          pinLockedPermanent: nextLockout.pinLockedPermanent
        };

        tx.update(memberRef, {
          pinFails: updated.pinFails,
          pinLockedUntil: updated.pinLockedUntil,
          pinLockedPermanent: updated.pinLockedPermanent
        });
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async completeProfileSwitchWithPin(
      input: CompletePinSwitchInput
    ): Promise<CompletePinSwitchResult> {
      const now = new Date(input.nowIso);

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const memberRef = firestore.collection(COLLECTIONS.members).doc(input.memberId);
        const sessionRef = firestore.collection(COLLECTIONS.sessions).doc(input.sessionTokenHash);

        const [famSnap, memberSnap, sessionSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(memberRef),
          tx.get(sessionRef)
        ]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          memberSnap,
          parseMemberRecord,
          'member_not_found',
          `Member "${input.memberId}" does not exist.`
        );

        if (existing.archivedAt !== undefined) {
          return { ok: false, reason: 'archived', member: existing };
        }

        const currentState: PinLockoutState = {
          pinFails: existing.pinFails,
          pinLockedUntil: existing.pinLockedUntil,
          pinLockedPermanent: existing.pinLockedPermanent
        };
        if (getPinLockoutStatus(currentState, now).locked) {
          return { ok: false, reason: 'locked', member: existing };
        }

        if (existing.pinHash !== input.expectedPinHash) {
          return { ok: false, reason: 'pin_changed', member: existing };
        }

        if (!sessionSnap.exists || !sessionSnap.data()) {
          return { ok: false, reason: 'session_missing', member: existing };
        }

        const existingSession = parseSessionRecord(input.sessionTokenHash, sessionSnap.data()!);
        if (isSessionExpired(existingSession.expiresAt, now)) {
          bumpFamilyRevision(tx, famRef, family);
          tx.delete(sessionRef);
          return { ok: false, reason: 'session_missing', member: existing };
        }
        const updatedSession: SessionRecord = { ...existingSession };
        if (input.sessionPatch.memberId !== undefined) {
          updatedSession.memberId = input.sessionPatch.memberId;
        }
        if (input.sessionPatch.lockedKidId !== undefined) {
          updatedSession.lockedKidId = input.sessionPatch.lockedKidId;
        }
        if (input.sessionPatch.activeMemberId !== undefined) {
          updatedSession.activeMemberId = input.sessionPatch.activeMemberId;
        }
        if (input.sessionPatch.parentUnlockedAt !== undefined) {
          updatedSession.parentUnlockedAt = input.sessionPatch.parentUnlockedAt;
        }
        if (input.sessionPatch.expiresAt !== undefined) {
          updatedSession.expiresAt = input.sessionPatch.expiresAt;
        }
        if (input.sessionPatch.lastSeenAt !== undefined) {
          updatedSession.lastSeenAt = input.sessionPatch.lastSeenAt;
        }
        if (input.sessionPatch.label === null) {
          delete updatedSession.label;
        } else if (input.sessionPatch.label !== undefined) {
          updatedSession.label = input.sessionPatch.label;
        }

        let updatedMember = existing;
        if (
          existing.pinFails > 0 ||
          existing.pinLockedUntil !== null ||
          existing.pinLockedPermanent
        ) {
          const cleared = resetPinLockout();
          updatedMember = {
            ...existing,
            pinFails: cleared.pinFails,
            pinLockedUntil: cleared.pinLockedUntil,
            pinLockedPermanent: cleared.pinLockedPermanent
          };
          tx.update(memberRef, {
            pinFails: updatedMember.pinFails,
            pinLockedUntil: updatedMember.pinLockedUntil,
            pinLockedPermanent: updatedMember.pinLockedPermanent
          });
        }

        bumpFamilyRevision(tx, famRef, family);
        tx.set(sessionRef, serializeSessionRecord(updatedSession));
        return { ok: true, member: updatedMember, session: updatedSession };
      });
    },

    async archiveKid(kidId: string, archivedAt: string): Promise<MemberRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const memberRef = firestore.collection(COLLECTIONS.members).doc(kidId);
        const lockedSessionsQuery = firestore
          .collection(COLLECTIONS.sessions)
          .where('lockedKidId', '==', kidId);
        const activeSessionsQuery = firestore
          .collection(COLLECTIONS.sessions)
          .where('activeMemberId', '==', kidId);

        const [famSnap, memberSnap, lockedSessionsSnap, activeSessionsSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(memberRef),
          tx.get(lockedSessionsQuery),
          tx.get(activeSessionsQuery)
        ]);

        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          memberSnap,
          parseMemberRecord,
          'member_not_found',
          `Member "${kidId}" does not exist.`
        );
        if (existing.role !== 'kid') {
          throw new StoreError('member_not_kid', `Member "${kidId}" is not a Kid.`);
        }

        const updated: MemberRecord = { ...existing, archivedAt };

        const deletedSessionPaths = new Set<string>();
        for (const doc of lockedSessionsSnap.docs) {
          deletedSessionPaths.add(doc.ref.path);
          tx.delete(doc.ref);
        }

        for (const doc of activeSessionsSnap.docs) {
          if (deletedSessionPaths.has(doc.ref.path)) {
            continue;
          }
          const session = parseSessionRecord(doc.id, doc.data());
          const fallbackActive = session.kind === 'parent' ? session.memberId : null;
          tx.update(doc.ref, { activeMemberId: fallbackActive });
        }

        tx.update(memberRef, { archivedAt });
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async permanentlyDeleteArchivedKid(kidId: string): Promise<void> {
      const firestore = ctx.resolveDb();
      const famRef = ctx.familyRef(firestore);
      const memberRef = firestore.collection(COLLECTIONS.members).doc(kidId);

      const [famSnap, memberSnap] = await Promise.all([famRef.get(), memberRef.get()]);
      requireFamilyFromSnapshot(famSnap);
      const member = requireDocFromSnapshot(
        memberSnap,
        parseMemberRecord,
        'member_not_found',
        `Member "${kidId}" does not exist.`
      );
      if (member.role !== 'kid') {
        throw new StoreError('member_not_kid', `Member "${kidId}" is not a Kid.`);
      }
      if (!member.archivedAt) {
        throw new StoreError(
          'member_not_archived',
          `Kid "${kidId}" must be archived before permanent deletion.`
        );
      }

      const idPrefix = `${kidId}_`;
      const idUpper = prefixUpperBound(idPrefix);

      const [
        choresSnap,
        pendingChoresSnap,
        completionsSnap,
        requestsSnap,
        cashoutsSnap,
        goalsSnap,
        habitChecksByFieldSnap,
        habitChecksByIdSnap,
        ledgerSnap,
        daysByFieldSnap,
        daysByIdSnap,
        celebrationsSnap,
        lockedSessionsSnap,
        activeSessionsSnap,
        deviceLinksSnap
      ] = await Promise.all([
        firestore.collection(COLLECTIONS.chores).where('kidIds', 'array-contains', kidId).get(),
        firestore
          .collection(COLLECTIONS.chores)
          .where('pendingAssignment.kidIds', 'array-contains', kidId)
          .get(),
        firestore.collection(COLLECTIONS.completions).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.requests).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.cashouts).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.goals).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.habitChecks).where('kidId', '==', kidId).get(),
        firestore
          .collection(COLLECTIONS.habitChecks)
          .where(FieldPath.documentId(), '>=', idPrefix)
          .where(FieldPath.documentId(), '<', idUpper)
          .get(),
        firestore.collection(COLLECTIONS.ledger).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.days).where('kidId', '==', kidId).get(),
        firestore
          .collection(COLLECTIONS.days)
          .where(FieldPath.documentId(), '>=', idPrefix)
          .where(FieldPath.documentId(), '<', idUpper)
          .get(),
        firestore.collection(COLLECTIONS.celebrations).where('kidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.sessions).where('lockedKidId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.sessions).where('activeMemberId', '==', kidId).get(),
        firestore.collection(COLLECTIONS.deviceLinks).where('lockedKidId', '==', kidId).get()
      ]);

      const mutationsByPath = new Map<string, BatchMutation>();
      const queueDelete = (ref: DocumentReference) => {
        mutationsByPath.set(ref.path, { kind: 'delete', ref });
      };
      const queueUpdate = (ref: DocumentReference, data: Record<string, unknown>) => {
        const existing = mutationsByPath.get(ref.path);
        if (existing?.kind === 'delete') {
          return;
        }
        mutationsByPath.set(ref.path, { kind: 'update', ref, data });
      };

      const affectedChoresById = new Map<string, { ref: DocumentReference; chore: ChoreRecord }>();
      for (const doc of [...choresSnap.docs, ...pendingChoresSnap.docs]) {
        if (!affectedChoresById.has(doc.id)) {
          affectedChoresById.set(doc.id, {
            ref: doc.ref,
            chore: parseChoreRecord(doc.id, doc.data())
          });
        }
      }

      for (const { ref, chore } of affectedChoresById.values()) {
        const remainingKidIds = chore.kidIds.filter((id) => id !== kidId);
        let nextPending: PendingChoreAssignment | undefined;
        if (chore.pendingAssignment !== undefined) {
          const remainingPendingKidIds = chore.pendingAssignment.kidIds.filter(
            (id) => id !== kidId
          );
          if (remainingPendingKidIds.length > 0) {
            const nextPendingMode: ChoreMode =
              remainingPendingKidIds.length <= 1 && chore.pendingAssignment.mode === 'race'
                ? 'each'
                : chore.pendingAssignment.mode;
            nextPending = {
              effectiveFrom: chore.pendingAssignment.effectiveFrom,
              mode: nextPendingMode,
              kidIds: remainingPendingKidIds
            };
          }
        }

        if (remainingKidIds.length === 0 && nextPending === undefined) {
          queueDelete(ref);
        } else if (remainingKidIds.length === 0 && nextPending !== undefined) {
          queueUpdate(ref, {
            kidIds: nextPending.kidIds,
            mode: nextPending.mode,
            pendingAssignment: FieldValue.delete()
          });
        } else {
          const nextMode: ChoreMode =
            remainingKidIds.length <= 1 && chore.mode === 'race' ? 'each' : chore.mode;
          const updateData: Record<string, unknown> = {
            kidIds: remainingKidIds,
            mode: nextMode
          };
          if (chore.pendingAssignment !== undefined) {
            updateData.pendingAssignment =
              nextPending !== undefined
                ? {
                    effectiveFrom: nextPending.effectiveFrom,
                    mode: nextPending.mode,
                    kidIds: nextPending.kidIds
                  }
                : FieldValue.delete();
          }
          queueUpdate(ref, updateData);
        }
      }

      for (const snap of [
        completionsSnap,
        requestsSnap,
        cashoutsSnap,
        goalsSnap,
        habitChecksByFieldSnap,
        habitChecksByIdSnap,
        ledgerSnap,
        daysByFieldSnap,
        daysByIdSnap,
        celebrationsSnap,
        lockedSessionsSnap,
        deviceLinksSnap
      ]) {
        for (const doc of snap.docs) {
          queueDelete(doc.ref);
        }
      }

      for (const doc of activeSessionsSnap.docs) {
        if (mutationsByPath.get(doc.ref.path)?.kind === 'delete') {
          continue;
        }
        const session = parseSessionRecord(doc.id, doc.data());
        const fallbackActive = session.kind === 'parent' ? session.memberId : null;
        queueUpdate(doc.ref, { activeMemberId: fallbackActive });
      }

      // Delete dependent records and chore references first; delete members/{kidId} and bump rev
      // ONLY in the final batch so partial failures stay cleanly retryable without stranding data.
      const dependentMutations = Array.from(mutationsByPath.values());
      if (dependentMutations.length === 0) {
        const batch = firestore.batch();
        batch.delete(memberRef);
        bumpFamilyRevisionInBatch(batch, famRef);
        await batch.commit();
        return;
      }

      for (let offset = 0; offset < dependentMutations.length; offset += MAX_BATCH_OPERATIONS) {
        const chunk = dependentMutations.slice(offset, offset + MAX_BATCH_OPERATIONS);
        const isLastChunk = offset + MAX_BATCH_OPERATIONS >= dependentMutations.length;
        const batch = firestore.batch();

        for (const mutation of chunk) {
          switch (mutation.kind) {
            case 'delete':
              batch.delete(mutation.ref);
              break;
            case 'update':
              batch.update(mutation.ref, mutation.data);
              break;
            default:
              assertNever(mutation);
          }
        }

        if (isLastChunk) {
          batch.delete(memberRef);
          bumpFamilyRevisionInBatch(batch, famRef);
        }

        await batch.commit();
      }
    }
  };
}
