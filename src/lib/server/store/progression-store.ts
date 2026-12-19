import { BELT_IDS, makeBeltCelebrationId } from '$lib/server/domain';
import { parseCelebrationRecord, parseMemberRecord, serializeCelebrationRecord } from './codecs';
import {
  bumpFamilyRevision,
  requireDocFromSnapshot,
  requireFamilyFromSnapshot,
  runFamilyTransaction,
  type StoreContext
} from './context';
import {
  COLLECTIONS,
  StoreError,
  type ApplyKidProgressionInput,
  type ApplyKidProgressionResult,
  type AwardKidBadgesInput,
  type AwardKidBadgesResult,
  type BadgeCelebrationInput,
  type CelebrationRecord,
  type FamilyStore,
  type MemberRecord
} from './types';

export type ProgressionStoreMethods = Pick<
  FamilyStore,
  'applyKidProgressionUpdate' | 'awardKidBadges'
>;

function deduplicateBadgeCelebrations(
  items: readonly BadgeCelebrationInput[]
): BadgeCelebrationInput[] {
  const seen = new Set<string>();
  const unique: BadgeCelebrationInput[] = [];
  for (const item of items) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      unique.push(item);
    }
  }
  return unique;
}

function assertNonNegativeSafeInteger(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(
      `${label} must be a non-negative safe integer, received ${String(value)}.`
    );
  }
  return value;
}

export function createProgressionStore(ctx: StoreContext): ProgressionStoreMethods {
  return {
    async applyKidProgressionUpdate(
      input: ApplyKidProgressionInput
    ): Promise<ApplyKidProgressionResult> {
      const perfectDays = assertNonNegativeSafeInteger(input.perfectDays, 'perfectDays');
      const currentStreak = assertNonNegativeSafeInteger(input.streak.current, 'streak.current');
      const bestStreak = assertNonNegativeSafeInteger(input.streak.best, 'streak.best');

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const memberRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
        const beltCelId =
          input.beltCelebration !== undefined
            ? makeBeltCelebrationId(input.kidId, input.beltCelebration.belt)
            : null;
        const beltCelRef =
          beltCelId !== null ? firestore.collection(COLLECTIONS.celebrations).doc(beltCelId) : null;

        const badgeCelInputs = deduplicateBadgeCelebrations(input.badgeCelebrations ?? []);
        const badgeCelRefs = badgeCelInputs.map((item) =>
          firestore.collection(COLLECTIONS.celebrations).doc(item.id)
        );

        const [famSnap, memberSnap, beltCelSnap, ...badgeCelSnaps] = await Promise.all([
          tx.get(famRef),
          tx.get(memberRef),
          beltCelRef ? tx.get(beltCelRef) : Promise.resolve(null),
          ...badgeCelRefs.map((ref) => tx.get(ref))
        ]);

        const family = requireFamilyFromSnapshot(famSnap);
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

        // Enforce monotonic Belt rank inside the transaction so concurrent updates never demote.
        const currentBeltIndex = BELT_IDS.indexOf(member.belt);
        const candidateBeltIndex = BELT_IDS.indexOf(input.belt);
        const effectiveBelt = candidateBeltIndex > currentBeltIndex ? input.belt : member.belt;

        // Enforce monotonic Badges (never remove an already-earned badge).
        const mergedBadges: Record<string, string> = { ...member.badges };
        let badgesChanged = false;
        if (input.newBadges) {
          for (const [key, earnedAt] of Object.entries(input.newBadges)) {
            if (mergedBadges[key] === undefined) {
              mergedBadges[key] = earnedAt;
              badgesChanged = true;
            }
          }
        }

        const memberChanged =
          member.perfectDays !== perfectDays ||
          member.streak.current !== currentStreak ||
          member.streak.best !== bestStreak ||
          member.belt !== effectiveBelt ||
          badgesChanged;

        let beltCelebrationCreated = false;
        let beltCelebration: CelebrationRecord | null = null;
        if (
          input.beltCelebration !== undefined &&
          beltCelRef !== null &&
          beltCelId !== null &&
          input.beltCelebration.belt === effectiveBelt &&
          effectiveBelt !== 'white'
        ) {
          if (beltCelSnap && beltCelSnap.exists && beltCelSnap.data()) {
            beltCelebration = parseCelebrationRecord(beltCelSnap.id, beltCelSnap.data()!);
          } else {
            const celRecord: CelebrationRecord = {
              id: beltCelId,
              kidId: member.id,
              kind: 'belt',
              payload: {
                belt: effectiveBelt,
                beltName: input.beltCelebration.beltName,
                previousBelt: input.beltCelebration.previousBelt,
                perfectDays: input.beltCelebration.perfectDays,
                title: `${input.beltCelebration.beltName} belt`,
                subtitle: `${input.beltCelebration.perfectDays} perfect ${
                  input.beltCelebration.perfectDays === 1 ? 'day' : 'days'
                } reached`
              },
              createdAt: input.beltCelebration.createdAt
            };
            tx.create(beltCelRef, serializeCelebrationRecord(celRecord));
            beltCelebration = celRecord;
            beltCelebrationCreated = true;
          }
        }

        const badgeCelebrationsCreated: CelebrationRecord[] = [];
        for (let i = 0; i < badgeCelInputs.length; i++) {
          const snap = badgeCelSnaps[i];
          if (snap && snap.exists) {
            continue;
          }
          const badgeInput = badgeCelInputs[i];
          const celRecord: CelebrationRecord = {
            id: badgeInput.id,
            kidId: member.id,
            kind: 'badge',
            payload: { ...badgeInput.payload },
            createdAt: badgeInput.createdAt
          };
          tx.create(badgeCelRefs[i], serializeCelebrationRecord(celRecord));
          badgeCelebrationsCreated.push(celRecord);
        }

        const updatedMember: MemberRecord = {
          ...member,
          perfectDays,
          streak: {
            current: currentStreak,
            best: bestStreak
          },
          belt: effectiveBelt,
          badges: mergedBadges
        };

        if (memberChanged) {
          const memberPatch: Record<string, unknown> = {
            perfectDays: updatedMember.perfectDays,
            streak: { ...updatedMember.streak },
            belt: updatedMember.belt
          };
          if (badgesChanged) {
            memberPatch.badges = mergedBadges;
          }
          tx.update(memberRef, memberPatch);
        }

        const changed =
          memberChanged || beltCelebrationCreated || badgeCelebrationsCreated.length > 0;
        if (changed) {
          bumpFamilyRevision(tx, famRef, family);
        }

        return {
          member: updatedMember,
          changed,
          beltCelebrationCreated,
          beltCelebration,
          badgeCelebrationsCreated
        };
      });
    },

    async awardKidBadges(input: AwardKidBadgesInput): Promise<AwardKidBadgesResult> {
      const badgeCelInputs = deduplicateBadgeCelebrations(input.badgeCelebrations);

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const memberRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
        const badgeCelRefs = badgeCelInputs.map((item) =>
          firestore.collection(COLLECTIONS.celebrations).doc(item.id)
        );

        const [famSnap, memberSnap, ...badgeCelSnaps] = await Promise.all([
          tx.get(famRef),
          tx.get(memberRef),
          ...badgeCelRefs.map((ref) => tx.get(ref))
        ]);

        const family = requireFamilyFromSnapshot(famSnap);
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

        const mergedBadges: Record<string, string> = { ...member.badges };
        const awardedKeys: string[] = [];
        for (const [key, earnedAt] of Object.entries(input.newBadges)) {
          if (mergedBadges[key] === undefined) {
            mergedBadges[key] = earnedAt;
            awardedKeys.push(key);
          }
        }

        const badgeCelebrationsCreated: CelebrationRecord[] = [];
        for (let i = 0; i < badgeCelInputs.length; i++) {
          const snap = badgeCelSnaps[i];
          if (snap && snap.exists) {
            continue;
          }
          const badgeInput = badgeCelInputs[i];
          const celRecord: CelebrationRecord = {
            id: badgeInput.id,
            kidId: member.id,
            kind: 'badge',
            payload: { ...badgeInput.payload },
            createdAt: badgeInput.createdAt
          };
          tx.create(badgeCelRefs[i], serializeCelebrationRecord(celRecord));
          badgeCelebrationsCreated.push(celRecord);
        }

        const updatedMember: MemberRecord =
          awardedKeys.length > 0 ? { ...member, badges: mergedBadges } : member;

        if (awardedKeys.length > 0) {
          tx.update(memberRef, { badges: mergedBadges });
        }

        const changed = awardedKeys.length > 0 || badgeCelebrationsCreated.length > 0;
        if (changed) {
          bumpFamilyRevision(tx, famRef, family);
        }

        return {
          member: updatedMember,
          awardedKeys,
          badgeCelebrationsCreated,
          changed
        };
      });
    }
  };
}
