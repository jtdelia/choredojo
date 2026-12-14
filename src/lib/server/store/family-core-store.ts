import {
  assertValidBeltLadder,
  assertValidTimeZone,
  cloneDefaultBeltLadder
} from '$lib/server/domain';
import {
  buildNewMemberRecord,
  parseFamilyRecord,
  serializeChoreRecord,
  serializeFamilyRecord,
  serializeHabitRecord,
  serializeMemberRecord
} from './codecs';
import { readRequiredFamily, runFamilyTransaction, type StoreContext } from './context';
import {
  COLLECTIONS,
  StoreError,
  type ChoreRecord,
  type CreateFamilySetupInput,
  type CreateFamilySetupResult,
  type FamilyRecord,
  type FamilyStore,
  type HabitRecord,
  type UpdateFamilySettingsPatch
} from './types';

export type FamilyCoreStoreMethods = Pick<
  FamilyStore,
  'getFamily' | 'getRevision' | 'createFamilySetup' | 'updateFamilySettings'
>;

export function createFamilyCoreStore(ctx: StoreContext): FamilyCoreStoreMethods {
  return {
    async getFamily(): Promise<FamilyRecord | null> {
      const snapshot = await ctx.familyRef().get();
      if (!snapshot.exists) {
        return null;
      }

      const data = snapshot.data();
      if (!data) {
        return null;
      }

      return parseFamilyRecord(data);
    },

    async getRevision(): Promise<number | null> {
      const snapshot = await ctx.familyRef().get();
      if (!snapshot.exists) {
        return null;
      }
      const data = snapshot.data();
      if (!data) {
        return null;
      }
      return parseFamilyRecord(data).rev;
    },

    async createFamilySetup(input: CreateFamilySetupInput): Promise<CreateFamilySetupResult> {
      assertValidTimeZone(input.family.timezone);
      const beltLadder = input.family.beltLadder
        ? input.family.beltLadder.map((step) => ({ ...step }))
        : cloneDefaultBeltLadder();
      assertValidBeltLadder(beltLadder);

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const existingFamily = await tx.get(famRef);
        if (existingFamily.exists) {
          throw new StoreError('family_already_exists', 'Family has already been set up.');
        }

        const parentSessionRef = input.parentSessionTokenHash
          ? firestore.collection(COLLECTIONS.sessions).doc(input.parentSessionTokenHash)
          : null;
        const parentSessionSnap = parentSessionRef ? await tx.get(parentSessionRef) : null;

        const family: FamilyRecord = {
          name: input.family.name,
          timezone: input.family.timezone,
          rev: 1,
          beltLadder,
          createdAt: input.family.createdAt
        };

        const parentRef = input.parent.id
          ? firestore.collection(COLLECTIONS.members).doc(input.parent.id)
          : firestore.collection(COLLECTIONS.members).doc();
        const parent = buildNewMemberRecord(parentRef.id, {
          role: 'parent',
          name: input.parent.name,
          email: input.parent.email,
          color: input.parent.color,
          avatar: input.parent.avatar,
          pinHash: input.parent.pinHash,
          createdAt: input.family.createdAt
        });

        const kidEntries = input.kids.map((kidInput) => {
          const kidRef = kidInput.id
            ? firestore.collection(COLLECTIONS.members).doc(kidInput.id)
            : firestore.collection(COLLECTIONS.members).doc();
          const kid = buildNewMemberRecord(kidRef.id, {
            role: 'kid',
            name: kidInput.name,
            age: kidInput.age,
            color: kidInput.color,
            avatar: kidInput.avatar,
            pinHash: kidInput.pinHash,
            createdAt: input.family.createdAt
          });
          return { ref: kidRef, record: kid };
        });

        const kidIds = kidEntries.map((entry) => entry.record.id);

        const choreEntries = (input.starterChores ?? []).map((preset) => {
          const choreRef = firestore.collection(COLLECTIONS.chores).doc();
          const chore: ChoreRecord = {
            id: choreRef.id,
            name: preset.name,
            icon: preset.icon,
            rewardCents: preset.rewardCents,
            enabled: true,
            mode: preset.mode,
            kidIds: [...kidIds],
            repeat: preset.repeat,
            days: [...preset.days]
          };
          return { ref: choreRef, record: chore };
        });

        const habitEntries = (input.starterHabits ?? []).map((preset) => {
          const habitRef = firestore.collection(COLLECTIONS.habits).doc();
          const habit: HabitRecord = {
            id: habitRef.id,
            name: preset.name,
            icon: preset.icon,
            starter: true
          };
          return { ref: habitRef, record: habit };
        });

        tx.set(famRef, serializeFamilyRecord(family));
        tx.set(parentRef, serializeMemberRecord(parent));
        for (const entry of kidEntries) {
          tx.set(entry.ref, serializeMemberRecord(entry.record));
        }
        for (const entry of choreEntries) {
          tx.set(entry.ref, serializeChoreRecord(entry.record));
        }
        for (const entry of habitEntries) {
          tx.set(entry.ref, serializeHabitRecord(entry.record));
        }
        if (parentSessionRef && parentSessionSnap?.exists) {
          tx.update(parentSessionRef, {
            memberId: parent.id,
            activeMemberId: parent.id
          });
        }

        return {
          family,
          parent,
          kids: kidEntries.map((entry) => entry.record),
          chores: choreEntries.map((entry) => entry.record),
          habits: habitEntries.map((entry) => entry.record)
        };
      });
    },

    async updateFamilySettings(patch: UpdateFamilySettingsPatch): Promise<FamilyRecord> {
      if (patch.timezone !== undefined) {
        assertValidTimeZone(patch.timezone);
      }
      if (patch.beltLadder !== undefined) {
        assertValidBeltLadder(patch.beltLadder);
      }

      return runFamilyTransaction(ctx, async ({ tx, famRef }) => {
        const existing = await readRequiredFamily(tx, famRef);
        const updated: FamilyRecord = {
          ...existing,
          name: patch.name ?? existing.name,
          timezone: patch.timezone ?? existing.timezone,
          beltLadder: patch.beltLadder
            ? patch.beltLadder.map((step) => ({ ...step }))
            : existing.beltLadder,
          rev: existing.rev + 1
        };
        if (patch.lastRolledOverDate !== undefined) {
          updated.lastRolledOverDate = patch.lastRolledOverDate;
        }

        tx.set(famRef, serializeFamilyRecord(updated));
        return updated;
      });
    }
  };
}
