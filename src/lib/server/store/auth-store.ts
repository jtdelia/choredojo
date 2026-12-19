import { FieldValue, type Firestore, type Transaction } from 'firebase-admin/firestore';
import {
  parseDeviceLinkRecord,
  parseSessionRecord,
  serializeDeviceLinkRecord,
  serializeSessionRecord
} from './codecs';
import { isAlreadyExistsError, readOptionalDoc, sha256Hex, type StoreContext } from './context';
import {
  COLLECTIONS,
  StoreError,
  type ConsumeRateLimitInput,
  type CreateDeviceLinkInput,
  type CreateSessionInput,
  type DeviceLinkRecord,
  type FamilyStore,
  type RateLimitConsumeResult,
  type RedeemDeviceLinkInput,
  type RedeemDeviceLinkResult,
  type SessionRecord,
  type UpdateSessionPatch
} from './types';

export type AuthStoreMethods = Pick<
  FamilyStore,
  | 'createSession'
  | 'getSession'
  | 'getSessionById'
  | 'listSessions'
  | 'updateSession'
  | 'deleteSession'
  | 'deleteSessionById'
  | 'replaceSession'
  | 'createDeviceLink'
  | 'getDeviceLink'
  | 'listDeviceLinks'
  | 'redeemDeviceLink'
  | 'consumeRateLimitAttempt'
  | 'resetRateLimit'
>;

function rateLimitRef(firestore: Firestore, scope: string, key: string) {
  const docId = `${scope}_${sha256Hex(key)}`;
  return firestore.collection(COLLECTIONS.rateLimits).doc(docId);
}

async function incrementFamilyRevisionIfPresent(
  ctx: StoreContext,
  tx: Transaction,
  firestore: Firestore
): Promise<void> {
  const famRef = ctx.familyRef(firestore);
  const snap = await tx.get(famRef);
  if (snap.exists) {
    tx.update(famRef, { rev: FieldValue.increment(1) });
  }
}

export function createAuthStore(ctx: StoreContext): AuthStoreMethods {
  return {
    async createSession(input: CreateSessionInput): Promise<SessionRecord> {
      const firestore = ctx.resolveDb();
      const ref = firestore.collection(COLLECTIONS.sessions).doc(input.tokenHash);
      await firestore.runTransaction(async (tx) => {
        await incrementFamilyRevisionIfPresent(ctx, tx, firestore);
        tx.set(ref, serializeSessionRecord(input));
      });
      return { ...input };
    },

    async getSession(tokenHash: string): Promise<SessionRecord | null> {
      return readOptionalDoc(
        ctx.resolveDb().collection(COLLECTIONS.sessions).doc(tokenHash),
        parseSessionRecord
      );
    },

    async getSessionById(sessionId: string): Promise<SessionRecord | null> {
      const snap = await ctx
        .resolveDb()
        .collection(COLLECTIONS.sessions)
        .where('id', '==', sessionId)
        .limit(1)
        .get();
      if (snap.empty) {
        return null;
      }
      const doc = snap.docs[0];
      return parseSessionRecord(doc.id, doc.data());
    },

    async listSessions(): Promise<SessionRecord[]> {
      const snap = await ctx.resolveDb().collection(COLLECTIONS.sessions).get();
      return snap.docs.map((doc) => parseSessionRecord(doc.id, doc.data()));
    },

    async updateSession(
      tokenHash: string,
      patch: UpdateSessionPatch
    ): Promise<SessionRecord | null> {
      const firestore = ctx.resolveDb();
      const ref = firestore.collection(COLLECTIONS.sessions).doc(tokenHash);

      return firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists || !snap.data()) {
          return null;
        }
        const existing = parseSessionRecord(snap.id, snap.data()!);
        const updated: SessionRecord = { ...existing };

        if (patch.memberId !== undefined) updated.memberId = patch.memberId;
        if (patch.lockedKidId !== undefined) updated.lockedKidId = patch.lockedKidId;
        if (patch.activeMemberId !== undefined) updated.activeMemberId = patch.activeMemberId;
        if (patch.parentUnlockedAt !== undefined) updated.parentUnlockedAt = patch.parentUnlockedAt;
        if (patch.expiresAt !== undefined) updated.expiresAt = patch.expiresAt;
        if (patch.lastSeenAt !== undefined) updated.lastSeenAt = patch.lastSeenAt;
        if (patch.label === null) {
          delete updated.label;
        } else if (patch.label !== undefined) {
          updated.label = patch.label;
        }

        if (
          updated.memberId !== existing.memberId ||
          updated.lockedKidId !== existing.lockedKidId ||
          updated.activeMemberId !== existing.activeMemberId ||
          updated.label !== existing.label ||
          (updated.parentUnlockedAt === null) !== (existing.parentUnlockedAt === null)
        ) {
          await incrementFamilyRevisionIfPresent(ctx, tx, firestore);
        }

        tx.set(ref, serializeSessionRecord(updated));
        return updated;
      });
    },

    async deleteSession(tokenHash: string): Promise<boolean> {
      const firestore = ctx.resolveDb();
      const ref = firestore.collection(COLLECTIONS.sessions).doc(tokenHash);
      return firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          return false;
        }
        await incrementFamilyRevisionIfPresent(ctx, tx, firestore);
        tx.delete(ref);
        return true;
      });
    },

    async deleteSessionById(sessionId: string): Promise<boolean> {
      const firestore = ctx.resolveDb();
      const snap = await firestore
        .collection(COLLECTIONS.sessions)
        .where('id', '==', sessionId)
        .limit(1)
        .get();
      if (snap.empty) {
        return false;
      }
      const ref = snap.docs[0].ref;
      return firestore.runTransaction(async (tx) => {
        if (!(await tx.get(ref)).exists) {
          return false;
        }
        await incrementFamilyRevisionIfPresent(ctx, tx, firestore);
        tx.delete(ref);
        return true;
      });
    },

    async replaceSession(
      oldTokenHash: string,
      newSession: CreateSessionInput
    ): Promise<SessionRecord> {
      const firestore = ctx.resolveDb();
      const oldRef = firestore.collection(COLLECTIONS.sessions).doc(oldTokenHash);
      const newRef = firestore.collection(COLLECTIONS.sessions).doc(newSession.tokenHash);

      return firestore.runTransaction(async (tx) => {
        await incrementFamilyRevisionIfPresent(ctx, tx, firestore);
        tx.delete(oldRef);
        tx.set(newRef, serializeSessionRecord(newSession));
        return { ...newSession };
      });
    },

    async createDeviceLink(input: CreateDeviceLinkInput): Promise<DeviceLinkRecord> {
      const record: DeviceLinkRecord = {
        codeHash: input.codeHash,
        lockedKidId: input.lockedKidId,
        expiresAt: input.expiresAt,
        usedAt: null,
        createdAt: input.createdAt,
        createdBy: input.createdBy
      };
      try {
        const firestore = ctx.resolveDb();
        await firestore.runTransaction(async (tx) => {
          await incrementFamilyRevisionIfPresent(ctx, tx, firestore);
          tx.create(
            firestore.collection(COLLECTIONS.deviceLinks).doc(input.codeHash),
            serializeDeviceLinkRecord(record)
          );
        });
      } catch (error) {
        if (isAlreadyExistsError(error)) {
          throw new StoreError('device_link_already_exists', 'Device link code already exists.');
        }
        throw error;
      }
      return record;
    },

    async getDeviceLink(codeHash: string): Promise<DeviceLinkRecord | null> {
      return readOptionalDoc(
        ctx.resolveDb().collection(COLLECTIONS.deviceLinks).doc(codeHash),
        parseDeviceLinkRecord
      );
    },

    async listDeviceLinks(): Promise<DeviceLinkRecord[]> {
      const snap = await ctx.resolveDb().collection(COLLECTIONS.deviceLinks).get();
      return snap.docs.map((doc) => parseDeviceLinkRecord(doc.id, doc.data()));
    },

    async redeemDeviceLink(input: RedeemDeviceLinkInput): Promise<RedeemDeviceLinkResult> {
      const firestore = ctx.resolveDb();
      const linkRef = firestore.collection(COLLECTIONS.deviceLinks).doc(input.codeHash);
      const newSessionRef = firestore
        .collection(COLLECTIONS.sessions)
        .doc(input.newSession.tokenHash);
      const revokeSessionRef = input.revokeSessionTokenHash
        ? firestore.collection(COLLECTIONS.sessions).doc(input.revokeSessionTokenHash)
        : null;

      return firestore.runTransaction(async (tx) => {
        const linkSnap = await tx.get(linkRef);
        if (!linkSnap.exists || !linkSnap.data()) {
          throw new StoreError('device_link_not_found', 'Device link code was not found.');
        }

        const link = parseDeviceLinkRecord(linkSnap.id, linkSnap.data()!);
        if (link.usedAt !== null) {
          throw new StoreError('device_link_used', 'Device link code has already been used.');
        }

        const nowMs = Date.parse(input.nowIso);
        const expiresMs = Date.parse(link.expiresAt);
        if (!Number.isFinite(expiresMs) || !Number.isFinite(nowMs) || nowMs >= expiresMs) {
          throw new StoreError('device_link_expired', 'Device link code has expired.');
        }

        const updatedLink: DeviceLinkRecord = {
          ...link,
          usedAt: input.nowIso
        };

        await incrementFamilyRevisionIfPresent(ctx, tx, firestore);
        tx.update(linkRef, { usedAt: input.nowIso });
        if (revokeSessionRef) {
          tx.delete(revokeSessionRef);
        }
        tx.set(newSessionRef, serializeSessionRecord(input.newSession));

        return {
          link: updatedLink,
          session: { ...input.newSession }
        };
      });
    },

    async consumeRateLimitAttempt(input: ConsumeRateLimitInput): Promise<RateLimitConsumeResult> {
      const firestore = ctx.resolveDb();
      const ref = rateLimitRef(firestore, input.scope, input.key);
      const cutoff = input.nowMs - input.windowMs;

      return firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const rawAttempts = snap.exists ? snap.data()?.attempts : undefined;
        const recent = Array.isArray(rawAttempts)
          ? rawAttempts
              .filter(
                (ts): ts is number =>
                  typeof ts === 'number' && Number.isFinite(ts) && ts > cutoff && ts <= input.nowMs
              )
              .sort((a, b) => a - b)
          : [];

        if (recent.length >= input.maxAttempts) {
          const retryAfterMs = Math.max(1, recent[0] + input.windowMs - input.nowMs);
          return { allowed: false, retryAfterMs };
        }

        recent.push(input.nowMs);
        tx.set(ref, {
          scope: input.scope,
          attempts: recent,
          updatedAt: new Date(input.nowMs).toISOString()
        });
        return { allowed: true, retryAfterMs: 0 };
      });
    },

    async resetRateLimit(scope: string, key: string): Promise<void> {
      const ref = rateLimitRef(ctx.resolveDb(), scope, key);
      await ref.delete();
    }
  };
}
