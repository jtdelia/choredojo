import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createFamilyService } from './family-service';
import { createFamilyStore } from './store';
import { createFakeClock } from './testing/clock';
import { clearEmulators, disposeTestAdminApp, getTestFirestore } from './testing/emulators';

describe('Family service', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  describe('getFamilyStatus', () => {
    it('reports setup needed and computes Local day from the fallback time zone before a Family exists', async () => {
      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-06-15T03:30:00Z');
      const service = createFamilyService({
        store,
        clock,
        defaultTimezone: 'America/Los_Angeles'
      });

      const status = await service.getFamilyStatus();

      expect(status).toEqual({
        setupNeeded: true,
        family: null,
        timezone: 'America/Los_Angeles',
        localDay: '2026-06-14'
      });
    });

    it('defaults the fallback time zone to UTC when none is configured', async () => {
      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-06-15T03:30:00Z');
      const service = createFamilyService({ store, clock });

      const status = await service.getFamilyStatus();

      expect(status).toEqual({
        setupNeeded: true,
        family: null,
        timezone: 'UTC',
        localDay: '2026-06-15'
      });
    });

    it('reports the Family summary and uses the Family time zone once a Family document exists', async () => {
      await getTestFirestore().doc('family/main').set({
        name: 'The Smiths',
        timezone: 'America/Los_Angeles',
        rev: 3
      });

      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-06-15T03:30:00Z');
      const service = createFamilyService({
        store,
        clock,
        defaultTimezone: 'UTC'
      });

      const status = await service.getFamilyStatus();

      expect(status).toEqual({
        setupNeeded: false,
        family: {
          name: 'The Smiths',
          timezone: 'America/Los_Angeles',
          rev: 3
        },
        timezone: 'America/Los_Angeles',
        localDay: '2026-06-14'
      });
    });

    it('transitions from setup needed to ready when a Family document is written', async () => {
      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-06-15T16:00:00.000Z');
      const service = createFamilyService({
        store,
        clock,
        defaultTimezone: 'UTC'
      });

      const before = await service.getFamilyStatus();
      expect(before).toEqual({
        setupNeeded: true,
        family: null,
        timezone: 'UTC',
        localDay: '2026-06-15'
      });

      // 2026-06-15T16:00:00Z is already 2026-06-16 01:00 in Asia/Tokyo (UTC+9)
      await getTestFirestore().doc('family/main').set({
        name: 'The Tanakas',
        timezone: 'Asia/Tokyo',
        rev: 1
      });

      const after = await service.getFamilyStatus();
      expect(after).toEqual({
        setupNeeded: false,
        family: {
          name: 'The Tanakas',
          timezone: 'Asia/Tokyo',
          rev: 1
        },
        timezone: 'Asia/Tokyo',
        localDay: '2026-06-16'
      });
    });

    it('rejects an invalid Family time zone stored in Firestore', async () => {
      await getTestFirestore().doc('family/main').set({
        name: 'Broken Zone Family',
        timezone: 'Mars/Olympus_Mons',
        rev: 1
      });

      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-06-15T12:00:00.000Z');
      const service = createFamilyService({ store, clock });

      await expect(service.getFamilyStatus()).rejects.toThrow(RangeError);
    });

    it('rejects an invalid fallback time zone when constructing the Family service', () => {
      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-06-15T03:30:00Z');

      expect(() =>
        createFamilyService({
          store,
          clock,
          defaultTimezone: 'Not/A_Real_Zone'
        })
      ).toThrow(RangeError);
    });
  });

  describe('Local day boundaries and DST transitions', () => {
    it('rolls over at local midnight in America/Los_Angeles rather than UTC midnight', async () => {
      await getTestFirestore().doc('family/main').set({
        name: 'The Smiths',
        timezone: 'America/Los_Angeles',
        rev: 1
      });

      const store = createFamilyStore(getTestFirestore());
      // Winter PST (UTC-8): 2026-01-15T07:59:59.999Z is 2026-01-14 23:59:59.999 PST
      const clock = createFakeClock('2026-01-15T07:59:59.999Z');
      const service = createFamilyService({ store, clock });

      expect((await service.getFamilyStatus()).localDay).toBe('2026-01-14');

      // 1 ms later is 2026-01-15 00:00:00.000 PST
      clock.advanceMs(1);
      expect((await service.getFamilyStatus()).localDay).toBe('2026-01-15');

      // UTC midnight for 2026-01-16 is still 16:00 PST on 2026-01-15
      clock.set('2026-01-16T00:00:00.000Z');
      expect((await service.getFamilyStatus()).localDay).toBe('2026-01-15');
    });

    it('handles the spring-forward DST transition in America/Los_Angeles (2026-03-08, 23-hour day)', async () => {
      await getTestFirestore().doc('family/main').set({
        name: 'The Smiths',
        timezone: 'America/Los_Angeles',
        rev: 1
      });

      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-03-08T07:59:59.999Z');
      const service = createFamilyService({ store, clock });

      // 23:59:59.999 PST on Saturday
      expect((await service.getFamilyStatus()).localDay).toBe('2026-03-07');

      // 00:00:00.000 PST on Sunday
      clock.set('2026-03-08T08:00:00.000Z');
      expect((await service.getFamilyStatus()).localDay).toBe('2026-03-08');

      // 01:59:59.999 PST, right before clocks jump to 03:00 PDT
      clock.set('2026-03-08T09:59:59.999Z');
      expect((await service.getFamilyStatus()).localDay).toBe('2026-03-08');

      // 03:00:00.000 PDT, immediately after spring-forward
      clock.set('2026-03-08T10:00:00.000Z');
      expect((await service.getFamilyStatus()).localDay).toBe('2026-03-08');

      // 23:59:59.999 PDT (23 hours after local midnight)
      clock.set('2026-03-09T06:59:59.999Z');
      expect((await service.getFamilyStatus()).localDay).toBe('2026-03-08');

      // 00:00:00.000 PDT on Monday
      clock.set('2026-03-09T07:00:00.000Z');
      expect((await service.getFamilyStatus()).localDay).toBe('2026-03-09');
    });

    it('handles the fall-back DST transition in America/Los_Angeles (2026-11-01, 25-hour day)', async () => {
      await getTestFirestore().doc('family/main').set({
        name: 'The Smiths',
        timezone: 'America/Los_Angeles',
        rev: 1
      });

      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-11-01T06:59:59.999Z');
      const service = createFamilyService({ store, clock });

      // 23:59:59.999 PDT on Saturday
      expect((await service.getFamilyStatus()).localDay).toBe('2026-10-31');

      // 00:00:00.000 PDT on Sunday
      clock.set('2026-11-01T07:00:00.000Z');
      expect((await service.getFamilyStatus()).localDay).toBe('2026-11-01');

      // 01:59:59.999 PDT (first pass through 1 AM)
      clock.set('2026-11-01T08:59:59.999Z');
      expect((await service.getFamilyStatus()).localDay).toBe('2026-11-01');

      // 01:00:00.000 PST (repeated 1 AM after fall-back)
      clock.set('2026-11-01T09:00:00.000Z');
      expect((await service.getFamilyStatus()).localDay).toBe('2026-11-01');

      // 23:59:59.999 PST (25 hours after local midnight)
      clock.set('2026-11-02T07:59:59.999Z');
      expect((await service.getFamilyStatus()).localDay).toBe('2026-11-01');

      // 00:00:00.000 PST on Monday
      clock.set('2026-11-02T08:00:00.000Z');
      expect((await service.getFamilyStatus()).localDay).toBe('2026-11-02');
    });

    it('steps Local days cleanly across DST transitions, month ends, leap days, and year ends', async () => {
      await getTestFirestore().doc('family/main').set({
        name: 'The Smiths',
        timezone: 'America/Los_Angeles',
        rev: 1
      });

      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-03-08T08:00:00.000Z');
      const service = createFamilyService({ store, clock });

      const springDay = (await service.getFamilyStatus()).localDay;
      expect(springDay).toBe('2026-03-08');
      expect(service.addLocalDays(springDay, -1)).toBe('2026-03-07');
      expect(service.addLocalDays(springDay, 1)).toBe('2026-03-09');

      clock.set('2026-11-01T09:00:00.000Z');
      const fallDay = (await service.getFamilyStatus()).localDay;
      expect(fallDay).toBe('2026-11-01');
      expect(service.addLocalDays(fallDay, -1)).toBe('2026-10-31');
      expect(service.addLocalDays(fallDay, 1)).toBe('2026-11-02');

      clock.set('2024-02-28T20:00:00.000Z');
      const beforeLeapDay = (await service.getFamilyStatus()).localDay;
      expect(service.addLocalDays(beforeLeapDay, 1)).toBe('2024-02-29');
      expect(service.addLocalDays(beforeLeapDay, 2)).toBe('2024-03-01');

      clock.set('2026-12-31T20:00:00.000Z');
      const yearEnd = (await service.getFamilyStatus()).localDay;
      expect(service.addLocalDays(yearEnd, 1)).toBe('2027-01-01');

      expect(() => service.addLocalDays(springDay, 1.5)).toThrow(RangeError);
      expect(() => service.addLocalDays(springDay, Number.NaN)).toThrow(RangeError);

      clock.set('9999-12-31T12:00:00.000Z');
      const maxYearDay = (await service.getFamilyStatus()).localDay;
      expect(() => service.addLocalDays(maxYearDay, 1)).toThrow(RangeError);
      expect(() => service.addLocalDays(maxYearDay, Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
      expect(() => service.addLocalDays(yearEnd, -1_000_000)).toThrow(RangeError);
    });

    it('rejects fixed UTC offset strings as Family time zones', async () => {
      await getTestFirestore().doc('family/main').set({
        name: 'The Smiths',
        timezone: '+01:00',
        rev: 1
      });

      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-06-15T12:00:00.000Z');
      const service = createFamilyService({ store, clock });

      await expect(service.getFamilyStatus()).rejects.toThrow(RangeError);
    });
  });

  describe('whole-cent USD formatting', () => {
    it('formats zero, sub-dollar, multi-dollar, large, and negative whole-cent amounts', () => {
      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-06-15T12:00:00.000Z');
      const service = createFamilyService({ store, clock });

      expect(service.formatCents(0)).toBe('$0.00');
      expect(service.formatCents(-0)).toBe('$0.00');
      expect(service.formatCents(1)).toBe('$0.01');
      expect(service.formatCents(5)).toBe('$0.05');
      expect(service.formatCents(25)).toBe('$0.25');
      expect(service.formatCents(99)).toBe('$0.99');
      expect(service.formatCents(100)).toBe('$1.00');
      expect(service.formatCents(925)).toBe('$9.25');
      expect(service.formatCents(10000)).toBe('$100.00');
      expect(service.formatCents(100000)).toBe('$1,000.00');
      expect(service.formatCents(123456789)).toBe('$1,234,567.89');
      expect(service.formatCents(-1)).toBe('-$0.01');
      expect(service.formatCents(-150)).toBe('-$1.50');
      expect(service.formatCents(-123456)).toBe('-$1,234.56');
    });

    it('rejects non-integer and non-safe-integer cent values', () => {
      const store = createFamilyStore(getTestFirestore());
      const clock = createFakeClock('2026-06-15T12:00:00.000Z');
      const service = createFamilyService({ store, clock });

      expect(() => service.formatCents(0.5)).toThrow(RangeError);
      expect(() => service.formatCents(-1.25)).toThrow(RangeError);
      expect(() => service.formatCents(Number.NaN)).toThrow(RangeError);
      expect(() => service.formatCents(Number.POSITIVE_INFINITY)).toThrow(RangeError);
      expect(() => service.formatCents(Number.NEGATIVE_INFINITY)).toThrow(RangeError);
      expect(() => service.formatCents(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
    });
  });
});
