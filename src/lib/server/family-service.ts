import {
  addLocalDays as shiftLocalDays,
  assertValidTimeZone,
  createSystemClock,
  DEFAULT_TIMEZONE,
  formatCents as formatUsdCents,
  resolveTimeZone,
  toLocalDay,
  type Clock,
  type LocalDay
} from './domain';
import { createFamilyStore, type FamilyStore } from './store';

export interface FamilySummary {
  name: string;
  timezone: string;
  rev: number;
}

export type FamilyStatus =
  | {
      setupNeeded: true;
      family: null;
      timezone: string;
      localDay: LocalDay;
    }
  | {
      setupNeeded: false;
      family: FamilySummary;
      timezone: string;
      localDay: LocalDay;
    };

export interface FamilyServiceDependencies {
  store: Pick<FamilyStore, 'getFamily'>;
  clock: Clock;
  defaultTimezone?: string;
}

export interface FamilyService {
  getFamilyStatus(): Promise<FamilyStatus>;
  addLocalDays(day: LocalDay, deltaDays: number): LocalDay;
  formatCents(cents: number): string;
}

export function createFamilyService(deps: FamilyServiceDependencies): FamilyService {
  const fallbackTimezone = resolveTimeZone(deps.defaultTimezone, DEFAULT_TIMEZONE);

  return {
    async getFamilyStatus(): Promise<FamilyStatus> {
      const family = await deps.store.getFamily();
      const now = deps.clock.now();

      if (!family) {
        return {
          setupNeeded: true,
          family: null,
          timezone: fallbackTimezone,
          localDay: toLocalDay(now, fallbackTimezone)
        };
      }

      assertValidTimeZone(family.timezone);

      return {
        setupNeeded: false,
        family: {
          name: family.name,
          timezone: family.timezone,
          rev: family.rev
        },
        timezone: family.timezone,
        localDay: toLocalDay(now, family.timezone)
      };
    },
    addLocalDays(day: LocalDay, deltaDays: number): LocalDay {
      return shiftLocalDays(day, deltaDays);
    },
    formatCents(cents: number): string {
      return formatUsdCents(cents);
    }
  };
}

export function getFamilyService(env: NodeJS.ProcessEnv = process.env): FamilyService {
  return createFamilyService({
    store: createFamilyStore(),
    clock: createSystemClock(),
    defaultTimezone: env.TZ_DEFAULT
  });
}
