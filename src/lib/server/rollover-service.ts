import {
  addLocalDays,
  compareLocalDays,
  computeKidDayRecord,
  computeMissedOneTimePenalties,
  computePaydayAllowances,
  computeUnprocessedEndedDays,
  toLocalDay,
  type Clock,
  type DayRecord,
  type LedgerReconciliationResult,
  type LocalDay
} from './domain';
import type { FamilyServiceStore } from './family-service';
import { safeErrorCode } from './http-errors';
import type { CompletionRecord, FamilyRecord, FamilyStore, MemberRecord } from './store';

export interface RolloverLogger {
  error(message: string, details?: Record<string, unknown>): void;
}

export interface RolloverProgressionHookContext {
  date: LocalDay;
  dayRecords: readonly DayRecord[];
  family: FamilyRecord;
  now: Date;
}

export type RolloverProgressionHook = (ctx: RolloverProgressionHookContext) => Promise<void>;

export interface RolloverDayResult {
  date: LocalDay;
  dayRecordsWritten: number;
  penaltiesChargedCount: number;
  penaltiesChargedCents: number;
  allowanceDate: LocalDay;
  allowancesPaidCount: number;
  allowancesPaidCents: number;
}

export interface RolloverResult {
  ran: boolean;
  today: LocalDay;
  timezone: string;
  processedDays: LocalDay[];
  dayResults: RolloverDayResult[];
  totalDayRecordsWritten: number;
  totalPenaltiesChargedCount: number;
  totalPenaltiesChargedCents: number;
  totalAllowancesPaidCount: number;
  totalAllowancesPaidCents: number;
  reconciliation: LedgerReconciliationResult | null;
}

export interface RolloverRuntimeContext {
  store: FamilyServiceStore;
  clock: Clock;
  fallbackTimezone: string;
  requireStoreMethod: <K extends keyof FamilyStore>(method: K) => FamilyStore[K];
  reconcileFamilyLedgers: () => Promise<LedgerReconciliationResult>;
  onProgressionDay?: RolloverProgressionHook;
  onAllowancePaid?: (event: {
    kidId: string;
    date: LocalDay;
    amountCents: number;
    now: Date;
  }) => Promise<void>;
  logger?: RolloverLogger;
}

export interface RolloverServiceMethods {
  rolloverToNow(): Promise<RolloverResult>;
}

const DEFAULT_LOGGER: RolloverLogger = {
  error(message, details) {
    if (details) {
      console.error(message, details);
    } else {
      console.error(message);
    }
  }
};

export function createRolloverMethods(ctx: RolloverRuntimeContext): RolloverServiceMethods {
  const logger = ctx.logger ?? DEFAULT_LOGGER;
  let inFlight: Promise<RolloverResult> | null = null;

  async function executeRolloverToNow(): Promise<RolloverResult> {
    const now = ctx.clock.now();
    const nowIso = now.toISOString();
    const family = await ctx.store.getFamily();

    if (!family) {
      return {
        ran: false,
        today: toLocalDay(now, ctx.fallbackTimezone),
        timezone: ctx.fallbackTimezone,
        processedDays: [],
        dayResults: [],
        totalDayRecordsWritten: 0,
        totalPenaltiesChargedCount: 0,
        totalPenaltiesChargedCents: 0,
        totalAllowancesPaidCount: 0,
        totalAllowancesPaidCents: 0,
        reconciliation: null
      };
    }

    const today = toLocalDay(now, family.timezone);
    const yesterday = addLocalDays(today, -1);
    const endedDays = computeUnprocessedEndedDays({
      today,
      timezone: family.timezone,
      lastRolledOverDate: family.lastRolledOverDate,
      familyCreatedAt: family.createdAt
    });

    const getJobRun = ctx.requireStoreMethod('getJobRun');
    const recordJobRunIfAbsent = ctx.requireStoreMethod('recordJobRunIfAbsent');
    const payAllowanceIdempotent = ctx.requireStoreMethod('payAllowanceIdempotent');

    async function payAllowancesForLocalDay(
      allowanceDate: LocalDay,
      loadActiveKids: () => Promise<readonly MemberRecord[]>
    ): Promise<{ paidCount: number; paidCents: number }> {
      const existingAllowanceJob = await getJobRun('allowance', allowanceDate);
      if (existingAllowanceJob) {
        return { paidCount: 0, paidCents: 0 };
      }

      const activeKidsForPayday = await loadActiveKids();
      const payments = computePaydayAllowances({
        newDay: allowanceDate,
        activeKids: activeKidsForPayday
      });
      let paidCount = 0;
      let paidCents = 0;
      for (const payment of payments) {
        const paid = await payAllowanceIdempotent({
          kidId: payment.kidId,
          date: allowanceDate,
          amountCents: payment.amountCents,
          at: nowIso
        });
        if (paid.created && paid.paidCents > 0) {
          paidCount += 1;
          paidCents += paid.paidCents;
          if (ctx.onAllowancePaid) {
            try {
              await ctx.onAllowancePaid({
                kidId: payment.kidId,
                date: allowanceDate,
                amountCents: paid.paidCents,
                now
              });
            } catch (error) {
              logger.error('Post-commit allowance badge evaluation failed', {
                kidId: payment.kidId,
                date: allowanceDate,
                code: safeErrorCode(error)
              });
            }
          }
        }
      }
      await recordJobRunIfAbsent({ step: 'allowance', date: allowanceDate, ranAt: nowIso });
      return { paidCount, paidCents };
    }

    const dayResults: RolloverDayResult[] = [];
    const processedDays: LocalDay[] = [];
    let totalDayRecordsWritten = 0;
    let totalPenaltiesChargedCount = 0;
    let totalPenaltiesChargedCents = 0;
    let totalAllowancesPaidCount = 0;
    let totalAllowancesPaidCents = 0;

    if (endedDays.length > 0) {
      const listMembers = ctx.requireStoreMethod('listMembers');
      const listChores = ctx.requireStoreMethod('listChores');
      const listHabits = ctx.requireStoreMethod('listHabits');
      const listCompletionsForDate = ctx.requireStoreMethod('listCompletionsForDate');
      const listHabitChecksInRange = ctx.requireStoreMethod('listHabitChecksInRange');
      const writeDayRecordIfAbsent = ctx.requireStoreMethod('writeDayRecordIfAbsent');
      const getDayRecord = ctx.requireStoreMethod('getDayRecord');
      const chargeMissedPenaltyIdempotent = ctx.requireStoreMethod('chargeMissedPenaltyIdempotent');
      const advanceLastRolledOverDate = ctx.requireStoreMethod('advanceLastRolledOverDate');

      const [activeMembers, allChores, activeHabits, allHabitChecks] = await Promise.all([
        listMembers({ includeArchived: false }),
        listChores({ includeArchived: true }),
        listHabits({ includeArchived: false }),
        listHabitChecksInRange(endedDays[0], endedDays[endedDays.length - 1])
      ]);

      const activeKids = activeMembers
        .filter((member) => member.role === 'kid')
        .sort((a, b) => a.id.localeCompare(b.id));

      for (const endedDay of endedDays) {
        let dayRecordsWritten = 0;
        let penaltiesChargedCount = 0;
        let penaltiesChargedCents = 0;
        const allowanceDate = addLocalDays(endedDay, 1);

        let completionsForDay: CompletionRecord[] | null = null;
        const loadCompletionsForDay = async (): Promise<CompletionRecord[]> => {
          if (completionsForDay === null) {
            completionsForDay = await listCompletionsForDate(endedDay);
          }
          return completionsForDay;
        };

        // Step 1: Freeze DayRecord for each active kid
        let frozenDayRecords: DayRecord[] = [];
        const existingDaysJob = await getJobRun('days', endedDay);
        if (!existingDaysJob) {
          const completions = await loadCompletionsForDay();
          const dayHabitChecks = allHabitChecks.filter((check) => check.date === endedDay);

          for (const kid of activeKids) {
            const record = computeKidDayRecord({
              kid,
              date: endedDay,
              chores: allChores,
              completions,
              habits: activeHabits,
              habitChecks: dayHabitChecks
            });
            const written = await writeDayRecordIfAbsent(record);
            frozenDayRecords.push(written.record);
            if (written.created) {
              dayRecordsWritten += 1;
            }
          }
          await recordJobRunIfAbsent({ step: 'days', date: endedDay, ranAt: nowIso });
        }

        // Step 2: Charge missed one-time Chore penalties
        const existingPenaltiesJob = await getJobRun('penalties', endedDay);
        if (!existingPenaltiesJob) {
          const completions = await loadCompletionsForDay();
          const penalties = computeMissedOneTimePenalties({
            date: endedDay,
            chores: allChores,
            completions,
            activeKids
          });

          for (const penalty of penalties) {
            const charged = await chargeMissedPenaltyIdempotent({
              choreId: penalty.choreId,
              choreName: penalty.choreName,
              kidId: penalty.kidId,
              date: endedDay,
              penaltyCents: penalty.penaltyCents,
              at: nowIso
            });
            if (charged.created && charged.chargedCents > 0) {
              penaltiesChargedCount += 1;
              penaltiesChargedCents += charged.chargedCents;
            }
          }
          await recordJobRunIfAbsent({ step: 'penalties', date: endedDay, ranAt: nowIso });
        }

        // Step 3: Progression hook (Streaks / Belts / Badges plugged in by Phase 5)
        const existingProgressionJob = await getJobRun('progression', endedDay);
        if (!existingProgressionJob) {
          if (ctx.onProgressionDay) {
            if (frozenDayRecords.length === 0 && activeKids.length > 0) {
              const loaded = await Promise.all(
                activeKids.map((kid) => getDayRecord(kid.id, endedDay))
              );
              frozenDayRecords = loaded.filter((rec): rec is DayRecord => rec !== null);
            }
            await ctx.onProgressionDay({
              date: endedDay,
              dayRecords: frozenDayRecords,
              family,
              now
            });
          }
          await recordJobRunIfAbsent({ step: 'progression', date: endedDay, ranAt: nowIso });
        }

        // Step 4: Pay weekly Allowance for kids whose Payday is the new day
        const { paidCount: allowancesPaidCount, paidCents: allowancesPaidCents } =
          await payAllowancesForLocalDay(allowanceDate, async () => activeKids);

        await advanceLastRolledOverDate(endedDay);

        processedDays.push(endedDay);
        dayResults.push({
          date: endedDay,
          dayRecordsWritten,
          penaltiesChargedCount,
          penaltiesChargedCents,
          allowanceDate,
          allowancesPaidCount,
          allowancesPaidCents
        });
        totalDayRecordsWritten += dayRecordsWritten;
        totalPenaltiesChargedCount += penaltiesChargedCount;
        totalPenaltiesChargedCents += penaltiesChargedCents;
        totalAllowancesPaidCount += allowancesPaidCount;
        totalAllowancesPaidCents += allowancesPaidCents;
      }
    } else if (
      family.lastRolledOverDate !== undefined &&
      compareLocalDays(family.lastRolledOverDate, yesterday) === 0
    ) {
      // Safety check: if yesterday was already marked rolled over without paying today's Payday Allowance,
      // pay today's Payday Allowance once (idempotently gated by jobRuns/allowance_{today}).
      const listMembers = ctx.requireStoreMethod('listMembers');
      const todayAllowanceResult = await payAllowancesForLocalDay(today, async () => {
        const activeMembers = await listMembers({ includeArchived: false });
        return activeMembers
          .filter((member) => member.role === 'kid')
          .sort((a, b) => a.id.localeCompare(b.id));
      });
      totalAllowancesPaidCount += todayAllowanceResult.paidCount;
      totalAllowancesPaidCents += todayAllowanceResult.paidCents;
    }

    // Step 5: Reconcile all family ledgers and log any discrepancy
    const reconciliation = await ctx.reconcileFamilyLedgers();
    if (!reconciliation.ok) {
      logger.error('Ledger reconciliation discrepancy detected during day rollover', {
        today,
        timezone: family.timezone,
        discrepancyCount: reconciliation.discrepancies.length,
        discrepancies: reconciliation.discrepancies
      });
    }

    return {
      ran: true,
      today,
      timezone: family.timezone,
      processedDays,
      dayResults,
      totalDayRecordsWritten,
      totalPenaltiesChargedCount,
      totalPenaltiesChargedCents,
      totalAllowancesPaidCount,
      totalAllowancesPaidCents,
      reconciliation
    };
  }

  return {
    rolloverToNow(): Promise<RolloverResult> {
      if (inFlight !== null) {
        return inFlight;
      }
      const promise = executeRolloverToNow().finally(() => {
        if (inFlight === promise) {
          inFlight = null;
        }
      });
      inFlight = promise;
      return promise;
    }
  };
}
