import {
  compareLocalDays,
  makeHabitCheckId,
  MAX_HABITS_PER_KID,
  parseLocalDay,
  type LocalDay,
  type StarterHabitPreset
} from '$lib/server/domain';
import {
  parseHabitCheckRecord,
  parseHabitRecord,
  parseMemberRecord,
  serializeHabitCheckRecord,
  serializeHabitRecord
} from './codecs';
import {
  bumpFamilyRevision,
  readOptionalDoc,
  readRequiredFamily,
  requireDocFromSnapshot,
  requireFamilyFromSnapshot,
  runFamilyTransaction,
  type StoreContext
} from './context';
import {
  COLLECTIONS,
  StoreError,
  type CreateHabitInput,
  type FamilyStore,
  type HabitCheckRecord,
  type HabitRecord,
  type MemberRecord,
  type SetHabitCheckInput,
  type SetHabitCheckResult
} from './types';

export type HabitStoreMethods = Pick<
  FamilyStore,
  | 'getHabit'
  | 'listHabits'
  | 'createHabit'
  | 'archiveHabit'
  | 'ensureStarterHabits'
  | 'setKidHabits'
  | 'setHabitCheck'
  | 'listHabitChecksForKidInRange'
  | 'listHabitChecksInRange'
>;

function normalizeHabitIdList(habitIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const rawId of habitIds) {
    const trimmed = typeof rawId === 'string' ? rawId.trim() : '';
    if (trimmed.length === 0) {
      continue;
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      normalized.push(trimmed);
    }
  }
  return normalized;
}

export function createHabitStore(ctx: StoreContext): HabitStoreMethods {
  return {
    async getHabit(habitId: string): Promise<HabitRecord | null> {
      return readOptionalDoc(
        ctx.resolveDb().collection(COLLECTIONS.habits).doc(habitId),
        parseHabitRecord
      );
    },

    async listHabits(options: { includeArchived?: boolean } = {}): Promise<HabitRecord[]> {
      const includeArchived = options.includeArchived ?? true;
      const snap = await ctx.resolveDb().collection(COLLECTIONS.habits).get();
      const habits = snap.docs.map((doc) => parseHabitRecord(doc.id, doc.data()));
      return includeArchived ? habits : habits.filter((habit) => habit.archivedAt === undefined);
    },

    async createHabit(input: CreateHabitInput): Promise<HabitRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const habitRef = input.id
          ? firestore.collection(COLLECTIONS.habits).doc(input.id)
          : firestore.collection(COLLECTIONS.habits).doc();
        const family = await readRequiredFamily(tx, famRef);
        const habit: HabitRecord = {
          id: habitRef.id,
          name: input.name,
          icon: input.icon,
          starter: input.starter
        };

        tx.set(habitRef, serializeHabitRecord(habit));
        bumpFamilyRevision(tx, famRef, family);
        return habit;
      });
    },

    async archiveHabit(habitId: string, archivedAt: string): Promise<HabitRecord> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const habitRef = firestore.collection(COLLECTIONS.habits).doc(habitId);
        const membersCol = firestore.collection(COLLECTIONS.members);
        const [famSnap, habitSnap, membersSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(habitRef),
          tx.get(membersCol)
        ]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = requireDocFromSnapshot(
          habitSnap,
          parseHabitRecord,
          'habit_not_found',
          `Habit "${habitId}" does not exist.`
        );
        const updated: HabitRecord = { ...existing, archivedAt };

        tx.update(habitRef, { archivedAt });
        for (const memberDoc of membersSnap.docs) {
          const member = parseMemberRecord(memberDoc.id, memberDoc.data());
          if (member.habitIds.includes(habitId)) {
            tx.update(memberDoc.ref, {
              habitIds: member.habitIds.filter((id) => id !== habitId)
            });
          }
        }
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async ensureStarterHabits(presets: readonly StarterHabitPreset[]): Promise<HabitRecord[]> {
      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const habitsCol = firestore.collection(COLLECTIONS.habits);
        const [famSnap, habitsSnap] = await Promise.all([tx.get(famRef), tx.get(habitsCol)]);
        const family = requireFamilyFromSnapshot(famSnap);
        const existing = habitsSnap.docs.map((doc) => parseHabitRecord(doc.id, doc.data()));

        const existingIds = new Set(existing.map((habit) => habit.id));
        const existingStarterNames = new Set(
          existing.filter((habit) => habit.starter).map((habit) => habit.name.trim().toLowerCase())
        );

        const toCreate: Array<{ ref: ReturnType<typeof habitsCol.doc>; record: HabitRecord }> = [];
        for (const preset of presets) {
          const normalizedName = preset.name.trim().toLowerCase();
          if (existingIds.has(preset.id) || existingStarterNames.has(normalizedName)) {
            continue;
          }
          const ref = habitsCol.doc(preset.id);
          const record: HabitRecord = {
            id: ref.id,
            name: preset.name,
            icon: preset.icon,
            starter: true
          };
          existingIds.add(record.id);
          existingStarterNames.add(normalizedName);
          toCreate.push({ ref, record });
        }

        if (toCreate.length === 0) {
          return existing;
        }

        for (const entry of toCreate) {
          tx.set(entry.ref, serializeHabitRecord(entry.record));
        }
        bumpFamilyRevision(tx, famRef, family);
        return [...existing, ...toCreate.map((entry) => entry.record)];
      });
    },

    async setKidHabits(kidId: string, habitIds: readonly string[]): Promise<MemberRecord> {
      const normalized = normalizeHabitIdList(habitIds);
      if (normalized.length > MAX_HABITS_PER_KID) {
        throw new StoreError(
          'habit_limit_exceeded',
          `A kid can have at most ${MAX_HABITS_PER_KID} habits.`
        );
      }

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const memberRef = firestore.collection(COLLECTIONS.members).doc(kidId);
        const habitRefs = normalized.map((id) => firestore.collection(COLLECTIONS.habits).doc(id));
        const [famSnap, memberSnap, ...habitSnaps] = await Promise.all([
          tx.get(famRef),
          tx.get(memberRef),
          ...habitRefs.map((ref) => tx.get(ref))
        ]);

        const family = requireFamilyFromSnapshot(famSnap);
        const member = requireDocFromSnapshot(
          memberSnap,
          parseMemberRecord,
          'member_not_found',
          `Member "${kidId}" does not exist.`
        );
        if (member.role !== 'kid') {
          throw new StoreError('member_not_kid', `Member "${kidId}" is not a kid.`);
        }
        if (member.archivedAt !== undefined) {
          throw new StoreError('member_archived', `Kid "${kidId}" is archived.`);
        }

        for (let i = 0; i < habitSnaps.length; i += 1) {
          const habitId = normalized[i];
          const habit = requireDocFromSnapshot(
            habitSnaps[i],
            parseHabitRecord,
            'habit_not_found',
            `Habit "${habitId}" does not exist.`
          );
          if (habit.archivedAt !== undefined) {
            throw new StoreError('habit_archived', `Habit "${habitId}" is archived.`);
          }
        }

        const updated: MemberRecord = {
          ...member,
          habitIds: normalized
        };
        tx.update(memberRef, { habitIds: normalized });
        bumpFamilyRevision(tx, famRef, family);
        return updated;
      });
    },

    async setHabitCheck(input: SetHabitCheckInput): Promise<SetHabitCheckResult> {
      const validDate = parseLocalDay(input.date);
      const checkId = makeHabitCheckId(input.kidId, input.habitId, validDate);

      return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
        const memberRef = firestore.collection(COLLECTIONS.members).doc(input.kidId);
        const habitRef = firestore.collection(COLLECTIONS.habits).doc(input.habitId);
        const checkRef = firestore.collection(COLLECTIONS.habitChecks).doc(checkId);

        const [famSnap, memberSnap, habitSnap, checkSnap] = await Promise.all([
          tx.get(famRef),
          tx.get(memberRef),
          tx.get(habitRef),
          tx.get(checkRef)
        ]);

        const family = requireFamilyFromSnapshot(famSnap);
        const member = requireDocFromSnapshot(
          memberSnap,
          parseMemberRecord,
          'member_not_found',
          `Member "${input.kidId}" does not exist.`
        );
        if (member.role !== 'kid') {
          throw new StoreError('member_not_kid', `Member "${input.kidId}" is not a kid.`);
        }
        if (member.archivedAt !== undefined) {
          throw new StoreError('member_archived', `Kid "${input.kidId}" is archived.`);
        }

        const habit = requireDocFromSnapshot(
          habitSnap,
          parseHabitRecord,
          'habit_not_found',
          `Habit "${input.habitId}" does not exist.`
        );
        if (habit.archivedAt !== undefined) {
          throw new StoreError('habit_archived', `Habit "${input.habitId}" is archived.`);
        }
        if (!member.habitIds.includes(habit.id)) {
          throw new StoreError(
            'habit_not_assigned',
            `Habit "${input.habitId}" is not assigned to kid "${input.kidId}".`
          );
        }

        if (input.checked) {
          if (checkSnap.exists && checkSnap.data()) {
            const existingRecord = parseHabitCheckRecord(checkId, checkSnap.data()!);
            return {
              id: checkId,
              kidId: member.id,
              habitId: habit.id,
              date: validDate,
              checked: true,
              changed: false,
              record: existingRecord
            };
          }

          const record: HabitCheckRecord = {
            id: checkId,
            kidId: member.id,
            habitId: habit.id,
            date: validDate,
            checkedAt: input.checkedAt,
            checkedBy: input.checkedBy
          };
          tx.set(checkRef, serializeHabitCheckRecord(record));
          bumpFamilyRevision(tx, famRef, family);
          return {
            id: checkId,
            kidId: member.id,
            habitId: habit.id,
            date: validDate,
            checked: true,
            changed: true,
            record
          };
        }

        if (!checkSnap.exists) {
          return {
            id: checkId,
            kidId: member.id,
            habitId: habit.id,
            date: validDate,
            checked: false,
            changed: false,
            record: null
          };
        }

        tx.delete(checkRef);
        bumpFamilyRevision(tx, famRef, family);
        return {
          id: checkId,
          kidId: member.id,
          habitId: habit.id,
          date: validDate,
          checked: false,
          changed: true,
          record: null
        };
      });
    },

    async listHabitChecksInRange(
      startDate: LocalDay,
      endDate: LocalDay
    ): Promise<HabitCheckRecord[]> {
      const validStart = parseLocalDay(startDate);
      const validEnd = parseLocalDay(endDate);
      if (compareLocalDays(validStart, validEnd) > 0) {
        return [];
      }

      const collection = ctx.resolveDb().collection(COLLECTIONS.habitChecks);
      const snap =
        validStart === validEnd
          ? await collection.where('date', '==', validStart).get()
          : await collection.where('date', '>=', validStart).where('date', '<=', validEnd).get();

      return snap.docs
        .map((doc) => parseHabitCheckRecord(doc.id, doc.data()))
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    },

    async listHabitChecksForKidInRange(
      kidId: string,
      startDate: LocalDay,
      endDate: LocalDay
    ): Promise<HabitCheckRecord[]> {
      const validStart = parseLocalDay(startDate);
      const validEnd = parseLocalDay(endDate);
      if (compareLocalDays(validStart, validEnd) > 0) {
        return [];
      }

      const collection = ctx.resolveDb().collection(COLLECTIONS.habitChecks);
      const snap =
        validStart === validEnd
          ? await collection.where('date', '==', validStart).get()
          : await collection.where('date', '>=', validStart).where('date', '<=', validEnd).get();

      return snap.docs
        .map((doc) => parseHabitCheckRecord(doc.id, doc.data()))
        .filter((record) => record.kidId === kidId)
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    }
  };
}
