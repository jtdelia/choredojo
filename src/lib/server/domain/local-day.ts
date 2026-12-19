import type { Weekday } from './presets';

declare const localDayBrand: unique symbol;

/**
 * A calendar day (`YYYY-MM-DD`) in the Family's time zone.
 * See GLOSSARY.md ("Local day").
 */
export type LocalDay = string & { readonly [localDayBrand]: 'LocalDay' };

export const DEFAULT_TIMEZONE = 'UTC';

const LOCAL_DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const formatterCache = new Map<string, Intl.DateTimeFormat>();
const hourFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getDayFormatter(timezone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timezone);
  if (cached) {
    return cached;
  }

  const formatter = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  formatterCache.set(timezone, formatter);
  return formatter;
}

function getHourFormatter(timezone: string): Intl.DateTimeFormat {
  const cached = hourFormatterCache.get(timezone);
  if (cached) {
    return cached;
  }

  const formatter = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
    timeZone: timezone,
    hour: '2-digit',
    hourCycle: 'h23'
  });
  hourFormatterCache.set(timezone, formatter);
  return formatter;
}

const FIXED_OFFSET_PATTERN = /^[+-]\d/;

export function assertValidTimeZone(timezone: string): void {
  if (typeof timezone !== 'string' || timezone.trim() === '') {
    throw new RangeError('Time zone must be a non-empty IANA time zone identifier.');
  }
  const trimmed = timezone.trim();
  if (trimmed !== timezone || FIXED_OFFSET_PATTERN.test(trimmed)) {
    throw new RangeError(`Time zone must be a named IANA identifier, received "${timezone}".`);
  }
  getDayFormatter(timezone);
}

export function resolveTimeZone(
  timezone: string | undefined,
  fallback: string = DEFAULT_TIMEZONE
): string {
  const candidate = timezone?.trim();
  const resolved = candidate && candidate.length > 0 ? candidate : fallback.trim();
  assertValidTimeZone(resolved);
  return resolved;
}

export function toLocalDay(instant: Date, timezone: string): LocalDay {
  if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) {
    throw new RangeError('Instant must be a valid Date.');
  }

  const formatter = getDayFormatter(timezone);
  const parts = formatter.formatToParts(instant);

  let year = '';
  let month = '';
  let day = '';

  for (const part of parts) {
    if (part.type === 'year') {
      year = part.value;
    } else if (part.type === 'month') {
      month = part.value;
    } else if (part.type === 'day') {
      day = part.value;
    }
  }

  return `${year.padStart(4, '0')}-${month}-${day}` as LocalDay;
}

function parseLocalDayParts(value: string): { year: number; month: number; day: number } {
  const match = LOCAL_DAY_PATTERN.exec(value);
  if (!match) {
    throw new RangeError(`Invalid LocalDay "${value}": expected YYYY-MM-DD.`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const check = new Date(0);
  check.setUTCFullYear(year, month - 1, day);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid calendar date for LocalDay: "${value}".`);
  }

  return { year, month, day };
}

export function parseLocalDay(value: string): LocalDay {
  parseLocalDayParts(value);
  return value as LocalDay;
}

export function addLocalDays(day: LocalDay, deltaDays: number): LocalDay {
  if (!Number.isSafeInteger(deltaDays)) {
    throw new RangeError(`deltaDays must be a safe integer, received ${deltaDays}.`);
  }

  const parts = parseLocalDayParts(day);
  const shifted = new Date(0);
  shifted.setUTCFullYear(parts.year, parts.month - 1, parts.day + deltaDays);
  const shiftedYear = shifted.getUTCFullYear();
  if (!Number.isFinite(shifted.getTime()) || shiftedYear < 1 || shiftedYear > 9999) {
    throw new RangeError(
      `Shifting LocalDay "${day}" by ${deltaDays} days produces a date outside 0001-01-01..9999-12-31.`
    );
  }
  const year = String(shiftedYear).padStart(4, '0');
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const dayOfMonth = String(shifted.getUTCDate()).padStart(2, '0');

  return parseLocalDay(`${year}-${month}-${dayOfMonth}`);
}

export function compareLocalDays(a: LocalDay, b: LocalDay): -1 | 0 | 1 {
  parseLocalDayParts(a);
  parseLocalDayParts(b);
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

/**
 * Returns the calendar weekday (0 = Sunday .. 6 = Saturday) for a LocalDay
 * using pure UTC calendar math, completely unaffected by DST or host timezone.
 */
export function getLocalDayWeekday(day: LocalDay): Weekday {
  const parts = parseLocalDayParts(day);
  const utcDate = new Date(0);
  utcDate.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  return utcDate.getUTCDay() as Weekday;
}

/**
 * Returns the 24-hour local hour (0..23) of an instant in the given IANA timezone,
 * handling DST transitions and midnight normalization cleanly.
 */
export function getLocalHour(instant: Date, timezone: string): number {
  if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) {
    throw new RangeError('Instant must be a valid Date.');
  }
  assertValidTimeZone(timezone);

  const formatter = getHourFormatter(timezone);
  const parts = formatter.formatToParts(instant);
  for (const part of parts) {
    if (part.type === 'hour') {
      const parsed = Number.parseInt(part.value, 10);
      if (Number.isSafeInteger(parsed)) {
        return parsed === 24 ? 0 : parsed;
      }
    }
  }

  throw new RangeError(`Unable to determine local hour for timezone "${timezone}".`);
}
