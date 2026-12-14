import {
  BADGE_CATALOG,
  BELT_IDS,
  computeBeltForPerfectDays,
  computeBeltProgressInfo,
  computeKidProgression,
  computeWeeklyProgressSummary,
  DEFAULT_BELT_LADDER,
  getMondaySundayWeek,
  makeBeltCelebrationId,
  recomputeDayRecordAfterHabitToggle,
  toLocalDay,
  type BadgeKey,
  type BeltId,
  type BeltProgressInfo,
  type Clock,
  type DayRecord,
  type KidProgressionResult,
  type LocalDay,
  type WeeklyProgressSummary
} from './domain';
import {
  mapStoreError,
  type ActiveKidAccessContext,
  type KidSummary,
  type ParentAccessContext
} from './core-loop-service';
import type { FamilyServiceErrorCode, FamilyServiceStore, SessionContext } from './family-service';
import type { PastHabitCheckChangedEvent } from './habits-service';
import { safeErrorCode } from './http-errors';
import type { RolloverProgressionHookContext } from './rollover-service';
import type {
  ApplyKidProgressionResult,
  BeltCelebrationInput,
  FamilyRecord,
  FamilyStore,
  MemberRecord
} from './store';

export interface KidProgressBeltLadderStepView {
  id: BeltId;
  name: string;
  minPerfectDays: number;
  earned: boolean;
  isCurrent: boolean;
  isNext: boolean;
}

export interface KidProgressBadgeView {
  key: BadgeKey;
  name: string;
  description: string;
  icon: string;
  earned: boolean;
  earnedAt: string | null;
}

export interface KidProgressView {
  today: LocalDay;
  timezone: string;
  kid: KidSummary;
  streak: {
    current: number;
    best: number;
  };
  perfectDays: number;
  beltProgress: BeltProgressInfo;
  beltLadder: KidProgressBeltLadderStepView[];
  weekly: WeeklyProgressSummary;
  badges: KidProgressBadgeView[];
}

export interface KidProgressionUpdatedEvent {
  kid: MemberRecord;
  progression: KidProgressionResult;
  dayRecords: readonly DayRecord[];
  family: FamilyRecord;
  now: Date;
}

export interface ProgressionRuntimeContext {
  store: FamilyServiceStore;
  clock: Clock;
  createError: (code: FamilyServiceErrorCode, message: string) => Error;
  requireStoreMethod: <K extends keyof FamilyStore>(method: K) => FamilyStore[K];
  requireActiveKidAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ActiveKidAccessContext>;
  tryParentAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ParentAccessContext | null>;
  onKidProgressionUpdated?: (event: KidProgressionUpdatedEvent) => Promise<void>;
}

export interface ProgressionServiceMethods {
  getKidProgressView(
    session: SessionContext | null | undefined,
    kidId?: string
  ): Promise<KidProgressView>;
}

export interface ProgressionController {
  serviceMethods: ProgressionServiceMethods;
  recalculateKidProgression(
    kidId: string,
    now: Date,
    options?: { upToDate?: LocalDay; family?: FamilyRecord }
  ): Promise<ApplyKidProgressionResult | null>;
  handleRolloverProgressionDay(ctx: RolloverProgressionHookContext): Promise<void>;
  handlePastHabitCheckChanged(event: PastHabitCheckChangedEvent): Promise<void>;
  evaluateBeltsForFamily(family: FamilyRecord, now: Date): Promise<boolean>;
}

function toKidSummary(member: MemberRecord): KidSummary {
  return {
    id: member.id,
    name: member.name,
    color: member.color,
    avatar: member.avatar
  };
}

function buildBeltCelebrationInput(params: {
  kidId: string;
  belt: BeltId;
  previousBelt: BeltId;
  perfectDays: number;
  family: FamilyRecord;
  now: Date;
}): BeltCelebrationInput {
  const ladder =
    params.family.beltLadder.length > 0 ? params.family.beltLadder : DEFAULT_BELT_LADDER;
  const step = ladder.find((entry) => entry.id === params.belt);
  return {
    id: makeBeltCelebrationId(params.kidId, params.belt),
    belt: params.belt,
    beltName: step?.name ?? params.belt,
    previousBelt: params.previousBelt,
    perfectDays: params.perfectDays,
    createdAt: params.now.toISOString()
  };
}

export function createProgressionController(ctx: ProgressionRuntimeContext): ProgressionController {
  async function recalculateKidProgression(
    kidId: string,
    now: Date,
    options: { upToDate?: LocalDay; family?: FamilyRecord } = {}
  ): Promise<ApplyKidProgressionResult | null> {
    const family = options.family ?? (await ctx.store.getFamily());
    if (!family) {
      return null;
    }

    const getMember = ctx.requireStoreMethod('getMember');
    const listDayRecordsForKid = ctx.requireStoreMethod('listDayRecordsForKid');
    const applyKidProgressionUpdate = ctx.requireStoreMethod('applyKidProgressionUpdate');

    const [member, dayRecords] = await Promise.all([
      getMember(kidId),
      listDayRecordsForKid(kidId, options.upToDate ? { endDate: options.upToDate } : {})
    ]);

    if (!member || member.role !== 'kid' || member.archivedAt !== undefined) {
      return null;
    }

    const progression = computeKidProgression({
      dayRecords,
      currentBelt: member.belt,
      beltLadder: family.beltLadder
    });

    const beltCelebration =
      progression.promoted && progression.belt !== 'white'
        ? buildBeltCelebrationInput({
            kidId: member.id,
            belt: progression.belt,
            previousBelt: progression.previousBelt,
            perfectDays: progression.perfectDays,
            family,
            now
          })
        : undefined;

    let result: ApplyKidProgressionResult;
    try {
      result = await applyKidProgressionUpdate({
        kidId: member.id,
        perfectDays: progression.perfectDays,
        streak: progression.streak,
        belt: progression.belt,
        ...(beltCelebration ? { beltCelebration } : {})
      });
    } catch (error) {
      throw mapStoreError(error, ctx.createError);
    }

    if (ctx.onKidProgressionUpdated) {
      try {
        await ctx.onKidProgressionUpdated({
          kid: result.member,
          progression,
          dayRecords,
          family,
          now
        });
      } catch (error) {
        console.error('Post-commit progression badge evaluation failed', {
          kidId: result.member.id,
          code: safeErrorCode(error)
        });
      }
    }

    return result;
  }

  async function handleRolloverProgressionDay(
    hookCtx: RolloverProgressionHookContext
  ): Promise<void> {
    let kidIds: string[];
    if (hookCtx.dayRecords.length > 0) {
      kidIds = Array.from(new Set(hookCtx.dayRecords.map((record) => record.kidId))).sort((a, b) =>
        a.localeCompare(b)
      );
    } else {
      const listMembers = ctx.requireStoreMethod('listMembers');
      const activeMembers = await listMembers({ includeArchived: false });
      kidIds = activeMembers
        .filter((member) => member.role === 'kid')
        .map((member) => member.id)
        .sort((a, b) => a.localeCompare(b));
    }

    for (const kidId of kidIds) {
      await recalculateKidProgression(kidId, hookCtx.now, {
        upToDate: hookCtx.date,
        family: hookCtx.family
      });
    }
  }

  async function handlePastHabitCheckChanged(event: PastHabitCheckChangedEvent): Promise<void> {
    const getDayRecord = ctx.requireStoreMethod('getDayRecord');
    const getHabit = ctx.requireStoreMethod('getHabit');
    const updateDayRecord = ctx.requireStoreMethod('updateDayRecord');

    const [dayRecord, habit] = await Promise.all([
      getDayRecord(event.kidId, event.date),
      getHabit(event.habitId)
    ]);

    if (dayRecord !== null) {
      const updatedDay = recomputeDayRecordAfterHabitToggle(dayRecord, {
        habitId: event.habitId,
        habitName: habit?.name ?? 'Habit',
        checked: event.checked
      });
      if (updatedDay !== null) {
        try {
          await updateDayRecord(updatedDay);
        } catch (error) {
          throw mapStoreError(error, ctx.createError);
        }
      }
    }

    await recalculateKidProgression(event.kidId, event.now);
  }

  async function evaluateBeltsForFamily(family: FamilyRecord, now: Date): Promise<boolean> {
    if (
      typeof ctx.store.listMembers !== 'function' ||
      typeof ctx.store.applyKidProgressionUpdate !== 'function'
    ) {
      return false;
    }

    const listMembers = ctx.requireStoreMethod('listMembers');
    const applyKidProgressionUpdate = ctx.requireStoreMethod('applyKidProgressionUpdate');

    const activeMembers = await listMembers({ includeArchived: false });
    const activeKids = activeMembers
      .filter((member) => member.role === 'kid')
      .sort((a, b) => a.id.localeCompare(b.id));

    let anyPromoted = false;
    for (const kid of activeKids) {
      const nextBelt = computeBeltForPerfectDays(kid.perfectDays, family.beltLadder, kid.belt);
      if (BELT_IDS.indexOf(nextBelt) <= BELT_IDS.indexOf(kid.belt)) {
        continue;
      }

      const beltCelebration = buildBeltCelebrationInput({
        kidId: kid.id,
        belt: nextBelt,
        previousBelt: kid.belt,
        perfectDays: kid.perfectDays,
        family,
        now
      });

      const result = await applyKidProgressionUpdate({
        kidId: kid.id,
        perfectDays: kid.perfectDays,
        streak: kid.streak,
        belt: nextBelt,
        beltCelebration
      });
      if (result.changed) {
        anyPromoted = true;
      }
    }

    return anyPromoted;
  }

  const serviceMethods: ProgressionServiceMethods = {
    async getKidProgressView(
      session: SessionContext | null | undefined,
      kidId?: string
    ): Promise<KidProgressView> {
      const now = ctx.clock.now();
      const normalizedKidId = kidId === undefined ? undefined : kidId.trim();

      if (normalizedKidId === '') {
        throw ctx.createError('validation_error', 'Kid ID must be a non-empty string.');
      }

      let targetKid: MemberRecord;
      let family: FamilyRecord;
      let today: LocalDay;

      if (normalizedKidId === undefined) {
        const active = await ctx.requireActiveKidAccess(session, now);
        targetKid = active.kid;
        family = active.family;
        today = active.today;
      } else if (session?.kind === 'kid') {
        const active = await ctx.requireActiveKidAccess(session, now);
        if (active.kid.id !== normalizedKidId) {
          throw ctx.createError('forbidden', 'You can only view your own progress.');
        }
        targetKid = active.kid;
        family = active.family;
        today = active.today;
      } else {
        const parentAccess = await ctx.tryParentAccess(session, now);
        if (parentAccess !== null) {
          const getMember = ctx.requireStoreMethod('getMember');
          const member = await getMember(normalizedKidId);
          if (!member) {
            throw ctx.createError('not_found', `Kid "${normalizedKidId}" does not exist.`);
          }
          if (member.role !== 'kid') {
            throw ctx.createError('validation_error', `Member "${normalizedKidId}" is not a kid.`);
          }
          if (member.archivedAt !== undefined) {
            throw ctx.createError('not_found', `Kid "${normalizedKidId}" is archived.`);
          }
          targetKid = member;
          family = parentAccess.family;
          today = toLocalDay(now, parentAccess.family.timezone);
        } else {
          const active = await ctx.requireActiveKidAccess(session, now);
          if (active.kid.id !== normalizedKidId) {
            throw ctx.createError('forbidden', 'You can only view your own progress.');
          }
          targetKid = active.kid;
          family = active.family;
          today = active.today;
        }
      }

      const weekDays = getMondaySundayWeek(today);
      const weekStart = weekDays[0].date;
      const weekEnd = weekDays[6].date;

      const listDayRecordsForKid = ctx.requireStoreMethod('listDayRecordsForKid');
      const listLedgerEntries = ctx.requireStoreMethod('listLedgerEntries');

      const [weekDayRecords, ledgerEntries] = await Promise.all([
        listDayRecordsForKid(targetKid.id, { startDate: weekStart, endDate: weekEnd }),
        listLedgerEntries({ kidId: targetKid.id })
      ]);

      const effectiveLadder =
        family.beltLadder.length > 0 ? family.beltLadder : DEFAULT_BELT_LADDER;
      const beltProgress = computeBeltProgressInfo(
        targetKid.belt,
        targetKid.perfectDays,
        effectiveLadder
      );

      const currentBeltIndex = beltProgress.beltIndex;
      const beltLadder: KidProgressBeltLadderStepView[] = effectiveLadder.map((step, index) => ({
        id: step.id,
        name: step.name,
        minPerfectDays: step.minPerfectDays,
        earned: index <= currentBeltIndex,
        isCurrent: index === currentBeltIndex,
        isNext: index === currentBeltIndex + 1
      }));

      const weekly = computeWeeklyProgressSummary({
        today,
        timezone: family.timezone,
        ledgerEntries,
        dayRecords: weekDayRecords
      });

      const badges: KidProgressBadgeView[] = BADGE_CATALOG.map((badge) => {
        const earnedAt = targetKid.badges[badge.key] ?? null;
        return {
          key: badge.key,
          name: badge.name,
          description: badge.description,
          icon: badge.icon,
          earned: earnedAt !== null,
          earnedAt
        };
      });

      return {
        today,
        timezone: family.timezone,
        kid: toKidSummary(targetKid),
        streak: {
          current: targetKid.streak.current,
          best: targetKid.streak.best
        },
        perfectDays: targetKid.perfectDays,
        beltProgress,
        beltLadder,
        weekly,
        badges
      };
    }
  };

  return {
    serviceMethods,
    recalculateKidProgression,
    handleRolloverProgressionDay,
    handlePastHabitCheckChanged,
    evaluateBeltsForFamily
  };
}
