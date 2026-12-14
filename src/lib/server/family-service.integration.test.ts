import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from './auth';
import {
  BOARD_PARENT_IDLE_TIMEOUT_MS,
  cloneDefaultBeltLadder,
  DEVICE_LINK_TTL_MS,
  PIN_LOCKOUT_FIVE_MIN_MS,
  PIN_LOCKOUT_ONE_HOUR_MS,
  SESSION_TTL_MS
} from './domain';
import { createFamilyService } from './family-service';
import { createFamilyStore } from './store';
import { createFakeClock } from './testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from './testing/emulators';

async function issueEmulatorGoogleIdToken(params: {
  email: string;
  displayName?: string;
  emailVerified?: boolean;
}): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${params.email}`,
      email: params.email,
      email_verified: params.emailVerified ?? true,
      name: params.displayName ?? 'Parent User'
    }),
    providerId: 'google.com'
  }).toString();

  const response = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        postBody,
        requestUri: 'http://localhost',
        returnIdpCredential: true,
        returnSecureToken: true
      })
    }
  );

  if (!response.ok) {
    throw new Error(
      `Auth emulator signInWithIdp failed (${response.status}): ${await response.text()}`
    );
  }

  const data = (await response.json()) as { idToken: string };
  return data.idToken;
}

const FAST_TEST_PIN_PARAMS = { m: 64, t: 1, p: 1, dkLen: 32 } as const;

function buildTestService(
  options: {
    now?: string;
    allowlist?: string[];
    defaultTimezone?: string;
  } = {}
) {
  const clock = createFakeClock(options.now ?? '2026-06-15T12:00:00.000Z');
  const store = createFamilyStore(getTestFirestore());
  const allowlist = options.allowlist ?? ['mom@family.org', 'dad@family.org'];
  const googleVerifier = createGoogleIdTokenVerifier({
    auth: getTestAuth(),
    allowlist
  });
  const service = createFamilyService({
    store,
    clock,
    defaultTimezone: options.defaultTimezone ?? 'America/Los_Angeles',
    googleVerifier,
    pinHashParams: FAST_TEST_PIN_PARAMS
  });
  return { service, clock, store };
}

async function setupSampleFamily(now = '2026-06-15T12:00:00.000Z') {
  const ctx = buildTestService({ now });
  const momToken = await issueEmulatorGoogleIdToken({
    email: 'mom@family.org',
    displayName: 'Alex'
  });
  const signedIn = await ctx.service.signInWithGoogle(momToken, { label: 'Alex Phone' });
  const setup = await ctx.service.completeSetup(signedIn.session, {
    familyName: 'The Smiths',
    timezone: 'America/Los_Angeles',
    parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
    kids: [
      { name: 'Riley', age: 9, color: 'ocean', avatar: '🦖', pin: '4321' },
      { name: 'Sam', age: 7, color: 'forest', avatar: 'S', pin: '5678' }
    ]
  });
  return {
    ...ctx,
    parentToken: signedIn.token,
    parentSession: setup.session,
    parent: setup.parent,
    riley: setup.kids[0],
    sam: setup.kids[1]
  };
}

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

  describe('getRevision and read budget', () => {
    function createReadCountingFirestore(firestore: ReturnType<typeof getTestFirestore>) {
      const readPaths: string[] = [];

      const wrapDocRef = <T extends object>(docRef: T, path: string): T =>
        new Proxy(docRef, {
          get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver);
            if (prop === 'get' && typeof value === 'function') {
              return (...args: unknown[]) => {
                readPaths.push(path);
                return value.apply(target, args);
              };
            }
            return typeof value === 'function' ? value.bind(target) : value;
          }
        });

      const wrapQuery = <T extends object>(query: T, label: string): T =>
        new Proxy(query, {
          get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver);
            if (prop === 'get' && typeof value === 'function') {
              return (...args: unknown[]) => {
                readPaths.push(`query:${label}`);
                return value.apply(target, args);
              };
            }
            if (
              (prop === 'where' || prop === 'limit' || prop === 'orderBy') &&
              typeof value === 'function'
            ) {
              return (...args: unknown[]) => wrapQuery(value.apply(target, args) as object, label);
            }
            if (prop === 'doc' && typeof value === 'function') {
              return (docId?: string) => {
                const ref = value.apply(target, docId !== undefined ? [docId] : []) as {
                  path: string;
                };
                return wrapDocRef(ref, ref.path);
              };
            }
            return typeof value === 'function' ? value.bind(target) : value;
          }
        });

      const db = new Proxy(firestore, {
        get(target, prop, receiver) {
          const value = Reflect.get(target, prop, receiver);
          if (prop === 'doc' && typeof value === 'function') {
            return (docPath: string) => {
              const ref = value.call(target, docPath) as { path: string };
              return wrapDocRef(ref, ref.path);
            };
          }
          if (prop === 'collection' && typeof value === 'function') {
            return (collectionPath: string) => {
              const col = value.call(target, collectionPath) as object;
              return wrapQuery(col, collectionPath);
            };
          }
          if (prop === 'getAll' && typeof value === 'function') {
            return (...refs: Array<{ path?: string }>) => {
              for (const ref of refs) {
                readPaths.push(ref.path ?? 'getAll:unknown');
              }
              return value.apply(target, refs);
            };
          }
          if (prop === 'runTransaction' && typeof value === 'function') {
            return (fn: (tx: unknown) => Promise<unknown>) =>
              value.call(target, (tx: object) => {
                const wrappedTx = new Proxy(tx, {
                  get(txTarget, txProp, txReceiver) {
                    const txVal = Reflect.get(txTarget, txProp, txReceiver);
                    if (txProp === 'get' && typeof txVal === 'function') {
                      return (refOrQuery: { path?: string }) => {
                        readPaths.push(`tx:${refOrQuery.path ?? 'query'}`);
                        return txVal.call(txTarget, refOrQuery);
                      };
                    }
                    return typeof txVal === 'function' ? txVal.bind(txTarget) : txVal;
                  }
                });
                return fn(wrappedTx);
              });
          }
          return typeof value === 'function' ? value.bind(target) : value;
        }
      });

      return { db, readPaths };
    }

    it('returns { rev: 0 } before a Family exists while performing at most 1 Firestore document read', async () => {
      const { db, readPaths } = createReadCountingFirestore(getTestFirestore());
      const service = createFamilyService({
        store: createFamilyStore(db),
        clock: createFakeClock('2026-06-15T12:00:00.000Z')
      });

      const result = await service.getRevision();

      expect(result).toEqual({ rev: 0 });
      expect(readPaths).toEqual(['family/main']);
    });

    it('returns { rev } from family/main in at most 1 Firestore document read even with populated collections', async () => {
      const rawDb = getTestFirestore();
      await Promise.all([
        rawDb.doc('family/main').set({
          name: 'The Smiths',
          timezone: 'America/Los_Angeles',
          rev: 7
        }),
        rawDb.collection('members').doc('p1').set({
          role: 'parent',
          name: 'Alex',
          color: 'ember',
          avatar: 'A',
          pinHash: 'hash'
        }),
        rawDb.collection('chores').doc('c1').set({ name: 'Sweep', rewardCents: 50 }),
        rawDb.collection('sessions').doc('s1').set({ id: 'sess-1', kind: 'parent' })
      ]);

      const { db, readPaths } = createReadCountingFirestore(rawDb);
      const service = createFamilyService({
        store: createFamilyStore(db),
        clock: createFakeClock('2026-06-15T12:00:00.000Z')
      });

      const result = await service.getRevision();

      expect(result).toEqual({ rev: 7 });
      expect(readPaths).toHaveLength(1);
      expect(readPaths[0]).toBe('family/main');
    });
  });

  describe('Google sign-in, session resolution, sliding expiry, and sign-out', () => {
    it('signs in an allowlisted Parent before setup, creates a 90-day session, and resolves it', async () => {
      const { service } = buildTestService({ now: '2026-06-15T12:00:00.000Z' });
      const idToken = await issueEmulatorGoogleIdToken({
        email: 'MOM@Family.org',
        displayName: 'Alex'
      });

      const signedIn = await service.signInWithGoogle(idToken, { label: 'Alex Phone' });

      expect(signedIn.token.length).toBeGreaterThanOrEqual(32);
      expect(signedIn.setupNeeded).toBe(true);
      expect(signedIn.session).toMatchObject({
        kind: 'parent',
        memberId: null,
        activeMemberId: null,
        activeMemberRole: null,
        email: 'mom@family.org',
        canAccessParent: true,
        label: 'Alex Phone'
      });
      expect('tokenHash' in signedIn.session).toBe(false);

      const resolved = await service.resolveSession(signedIn.token);
      expect(resolved).toMatchObject({
        kind: 'parent',
        sessionId: signedIn.session.sessionId,
        memberId: null,
        activeMemberId: null,
        email: 'mom@family.org',
        canAccessParent: true
      });
    });

    it('rejects non-allowlisted, unverified, and invalid Google ID tokens', async () => {
      const { service } = buildTestService();
      const outsiderToken = await issueEmulatorGoogleIdToken({
        email: 'outsider@example.com',
        displayName: 'Outsider'
      });
      const unverifiedToken = await issueEmulatorGoogleIdToken({
        email: 'mom@family.org',
        emailVerified: false
      });

      await expect(service.signInWithGoogle(outsiderToken)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'auth_failed',
        authCode: 'email_not_allowed'
      });
      await expect(service.signInWithGoogle(unverifiedToken)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'auth_failed',
        authCode: 'email_unverified'
      });
      await expect(service.signInWithGoogle('not-a-jwt')).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'auth_failed',
        authCode: 'invalid_token'
      });
    });

    it('extends 90-day sliding expiry on use and expires sessions left unused for 90 days', async () => {
      const { service, clock } = buildTestService({ now: '2026-06-15T12:00:00.000Z' });
      const idToken = await issueEmulatorGoogleIdToken({ email: 'mom@family.org' });
      const signedIn = await service.signInWithGoogle(idToken);

      // Use after 30 days -> sliding expiry extends another 90 days from day 30
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
      clock.advanceMs(thirtyDaysMs);
      const extended = await service.resolveSession(signedIn.token);
      expect(extended).not.toBeNull();
      expect(extended?.lastSeenAt).toBe('2026-07-15T12:00:00.000Z');
      expect(Date.parse(extended!.expiresAt)).toBe(clock.now().getTime() + SESSION_TTL_MS);

      // 70 days after day 30 (day 100 from creation, <90 days since last use) -> still valid
      clock.advanceMs(70 * 24 * 60 * 60 * 1000);
      const stillValid = await service.resolveSession(signedIn.token);
      expect(stillValid).not.toBeNull();

      // Advance full 90 days with no use -> expired and deleted
      clock.advanceMs(SESSION_TTL_MS);
      expect(await service.resolveSession(signedIn.token)).toBeNull();

      // Even if clock went back, deleted session stays gone
      clock.advanceMs(-1000);
      expect(await service.resolveSession(signedIn.token)).toBeNull();
    });

    it('revokes sessions on signOut and returns null for unknown or empty tokens', async () => {
      const { service } = buildTestService();
      const idToken = await issueEmulatorGoogleIdToken({ email: 'mom@family.org' });
      const signedIn = await service.signInWithGoogle(idToken);

      expect(await service.resolveSession('')).toBeNull();
      expect(await service.resolveSession('unknown-token')).toBeNull();
      expect(await service.signOut('unknown-token')).toEqual({ signedOut: false });

      expect(await service.signOut(signedIn.token)).toEqual({ signedOut: true });
      expect(await service.resolveSession(signedIn.token)).toBeNull();
    });
  });

  describe('first-run setup and co-parent allowlist sign-in', () => {
    it('completes setup atomically, hashes PINs, creates starter chores/habits, binds session, and never exposes pinHash', async () => {
      const { service, store } = buildTestService({ now: '2026-06-15T12:00:00.000Z' });
      const idToken = await issueEmulatorGoogleIdToken({
        email: 'mom@family.org',
        displayName: 'Alex'
      });
      const signedIn = await service.signInWithGoogle(idToken);

      const setup = await service.completeSetup(signedIn.session, {
        familyName: 'The Smiths',
        timezone: 'America/Los_Angeles',
        parent: {
          name: 'Alex',
          color: 'ember',
          avatar: 'A',
          pin: '1234'
        },
        kids: [
          {
            name: 'Riley',
            age: 9,
            color: 'ocean',
            avatar: '🦖',
            pin: '4321'
          },
          {
            name: 'Sam',
            color: 'forest',
            pin: '567890'
          }
        ],
        starterChoreIds: ['wipe-counters', 'walk-dog'],
        starterHabitIds: ['make-bed', 'tidy-room']
      });

      expect(setup.family).toMatchObject({
        name: 'The Smiths',
        timezone: 'America/Los_Angeles',
        rev: 1
      });
      expect(setup.parent).toMatchObject({
        role: 'parent',
        name: 'Alex',
        email: 'mom@family.org',
        color: 'ember',
        avatar: 'A',
        hasPin: true,
        pinFails: 0
      });
      expect('pinHash' in setup.parent).toBe(false);

      expect(setup.kids).toHaveLength(2);
      expect(setup.kids[0]).toMatchObject({
        role: 'kid',
        name: 'Riley',
        age: 9,
        color: 'ocean',
        avatar: '🦖',
        hasPin: true
      });
      expect(setup.kids[1]).toMatchObject({
        role: 'kid',
        name: 'Sam',
        color: 'forest',
        avatar: 'S',
        hasPin: true
      });
      expect(setup.kids[1].age).toBeUndefined();
      expect('pinHash' in setup.kids[0]).toBe(false);

      expect(setup.chores).toHaveLength(2);
      expect(setup.chores.map((c) => c.name)).toEqual(['Wipe kitchen counters', 'Walk the dog']);
      expect(setup.chores[0].kidIds).toEqual(setup.kids.map((k) => k.id));
      expect(setup.habits).toHaveLength(2);
      expect(setup.habits.map((h) => h.name)).toEqual(['Make bed', 'Tidy room']);

      // Session is now bound to the created parent
      expect(setup.session).toMatchObject({
        kind: 'parent',
        sessionId: signedIn.session.sessionId,
        memberId: setup.parent.id,
        activeMemberId: setup.parent.id,
        activeMemberRole: 'parent',
        canAccessParent: true
      });

      const resolved = await service.resolveSession(signedIn.token);
      expect(resolved).toMatchObject({
        kind: 'parent',
        memberId: setup.parent.id,
        activeMemberId: setup.parent.id,
        activeMemberRole: 'parent',
        canAccessParent: true
      });

      // Verify stored PINs are argon2id hashes, not plaintext
      const storedParent = await store.getMember(setup.parent.id);
      expect(storedParent?.pinHash).toMatch(/^\$argon2id\$v=19\$/);
      expect(storedParent?.pinHash).not.toContain('1234');
      expect(await service.getRevision()).toEqual({ rev: 1 });
    });

    it('rejects second setup attempts, invalid inputs, and unauthenticated sessions', async () => {
      const { service } = buildTestService();
      const idToken = await issueEmulatorGoogleIdToken({ email: 'mom@family.org' });
      const signedIn = await service.signInWithGoogle(idToken);

      await expect(
        service.completeSetup(null, {
          familyName: 'No Auth',
          timezone: 'UTC',
          parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
          kids: []
        })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'unauthenticated' });

      await expect(
        service.completeSetup(signedIn.session, {
          familyName: 'Bad Zone',
          timezone: '+01:00',
          parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
          kids: []
        })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });

      await expect(
        service.completeSetup(signedIn.session, {
          familyName: 'Bad PIN',
          timezone: 'UTC',
          parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '12' },
          kids: []
        })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });

      await expect(
        service.completeSetup(signedIn.session, {
          familyName: 'Bad Preset',
          timezone: 'UTC',
          parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
          kids: [],
          starterChoreIds: ['nonexistent-preset']
        })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });

      await service.completeSetup(signedIn.session, {
        familyName: 'The Smiths',
        timezone: 'UTC',
        parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
        kids: []
      });

      await expect(
        service.completeSetup(signedIn.session, {
          familyName: 'Duplicate Family',
          timezone: 'UTC',
          parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
          kids: []
        })
      ).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'setup_already_completed'
      });
    });

    it('maps returning Parent and creates/links a co-parent on allowlist Google sign-in after setup', async () => {
      const { service } = buildTestService();
      const momToken = await issueEmulatorGoogleIdToken({
        email: 'mom@family.org',
        displayName: 'Alex'
      });
      const momSignIn = await service.signInWithGoogle(momToken);
      const setup = await service.completeSetup(momSignIn.session, {
        familyName: 'The Smiths',
        timezone: 'America/Los_Angeles',
        parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
        kids: []
      });

      // Returning primary parent reuses existing parent member without bumping rev
      const momAgain = await service.signInWithGoogle(momToken);
      expect(momAgain.setupNeeded).toBe(false);
      expect(momAgain.session.memberId).toBe(setup.parent.id);
      expect(momAgain.session.activeMemberId).toBe(setup.parent.id);
      expect(momAgain.session.activeMemberRole).toBe('parent');
      expect(await service.getRevision()).toEqual({ rev: 1 });

      // Co-parent signs in for the first time -> auto-creates parent member and bumps rev
      const dadToken = await issueEmulatorGoogleIdToken({
        email: 'dad@family.org',
        displayName: 'Jordan'
      });
      const dadFirst = await service.signInWithGoogle(dadToken);
      expect(dadFirst.setupNeeded).toBe(false);
      expect(dadFirst.session.memberId).toBeTruthy();
      expect(dadFirst.session.memberId).not.toBe(setup.parent.id);
      expect(dadFirst.session.activeMemberId).toBe(dadFirst.session.memberId);
      expect(dadFirst.session.activeMemberRole).toBe('parent');
      expect(await service.getRevision()).toEqual({ rev: 2 });

      // Co-parent signing in a second time reuses the same co-parent member
      const dadSecond = await service.signInWithGoogle(dadToken);
      expect(dadSecond.session.memberId).toBe(dadFirst.session.memberId);
      expect(await service.getRevision()).toEqual({ rev: 2 });
    });

    it('auto-links a pre-setup co-parent session after setup completes and requires setting a PIN before unlocking a Family board', async () => {
      const { service } = buildTestService();
      const momToken = await issueEmulatorGoogleIdToken({
        email: 'mom@family.org',
        displayName: 'Alex'
      });
      const dadToken = await issueEmulatorGoogleIdToken({
        email: 'dad@family.org',
        displayName: 'Jordan'
      });

      const momSignIn = await service.signInWithGoogle(momToken);
      const dadPreSetup = await service.signInWithGoogle(dadToken);
      expect(dadPreSetup.session.memberId).toBeNull();

      await service.completeSetup(momSignIn.session, {
        familyName: 'The Smiths',
        timezone: 'America/Los_Angeles',
        parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
        kids: []
      });

      // Resolving Dad's pre-setup token links him to a new co-parent member
      const dadResolved = await service.resolveSession(dadPreSetup.token);
      expect(dadResolved).toMatchObject({
        kind: 'parent',
        activeMemberRole: 'parent',
        canAccessParent: true
      });
      expect(dadResolved?.kind === 'parent' ? dadResolved.memberId : null).toBeTruthy();

      const coParentId = dadResolved!.activeMemberId!;
      const board = await service.markDeviceAsFamilyBoard(momSignIn.session);

      // Co-parent has no PIN yet -> cannot unlock board until setting one
      await expect(service.switchProfile(board.session, coParentId, '2222')).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });

      await service.updateMember(dadResolved, coParentId, { pin: '2222' });
      const unlocked = await service.switchProfile(board.session, coParentId, '2222');
      expect(unlocked).toMatchObject({
        kind: 'board',
        activeMemberId: coParentId,
        activeMemberRole: 'parent',
        canAccessParent: true
      });
    });
  });

  describe('devices, family board conversion, link codes, and rate limiting', () => {
    it('creates single-use 6-digit device link codes valid for 10 minutes and redeems them into Kid sessions', async () => {
      const { service, clock, parentSession, parent, riley } = await setupSampleFamily();

      const unlockedLink = await service.createDeviceLinkCode(parentSession);
      expect(unlockedLink.code).toMatch(/^[0-9]{6}$/);
      expect(unlockedLink.lockedKidId).toBeNull();
      expect(Date.parse(unlockedLink.expiresAt)).toBe(clock.now().getTime() + DEVICE_LINK_TTL_MS);

      // Cannot lock a link code to a parent or nonexistent member
      await expect(
        service.createDeviceLinkCode(parentSession, { lockedKidId: parent.id })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });
      await expect(
        service.createDeviceLinkCode(parentSession, { lockedKidId: 'missing-kid' })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'not_found' });

      // Redeem unlocked link code
      const redeemed = await service.redeemDeviceLinkCode(unlockedLink.code, undefined, {
        label: 'Shared iPad'
      });
      expect(redeemed.session).toMatchObject({
        kind: 'kid',
        lockedKidId: null,
        activeMemberId: null,
        activeMemberRole: null,
        canAccessParent: false,
        label: 'Shared iPad'
      });

      // Single-use: second redemption fails
      await expect(service.redeemDeviceLinkCode(unlockedLink.code)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'device_link_invalid'
      });

      // Locked link code with formatting (dash/space) locks directly to Riley
      const lockedLink = await service.createDeviceLinkCode(parentSession, {
        lockedKidId: riley.id
      });
      const formattedCode = `${lockedLink.code.slice(0, 3)}-${lockedLink.code.slice(3)}`;
      const lockedRedeemed = await service.redeemDeviceLinkCode(formattedCode);
      expect(lockedRedeemed.session).toMatchObject({
        kind: 'kid',
        lockedKidId: riley.id,
        activeMemberId: riley.id,
        activeMemberRole: 'kid',
        canAccessParent: false
      });

      // Kid sessions cannot create device link codes
      await expect(service.createDeviceLinkCode(lockedRedeemed.session)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });

      // Expired link code fails after 10 minutes
      const expiringLink = await service.createDeviceLinkCode(parentSession);
      clock.advanceMs(DEVICE_LINK_TTL_MS);
      await expect(service.redeemDeviceLinkCode(expiringLink.code)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'device_link_invalid'
      });
    });

    it('revokes an existing Parent session when redeeming a device link code on the same device', async () => {
      const { service, parentToken, parentSession, riley } = await setupSampleFamily();

      const link = await service.createDeviceLinkCode(parentSession, { lockedKidId: riley.id });
      const redeemed = await service.redeemDeviceLinkCode(link.code, parentToken);

      expect(redeemed.session.kind).toBe('kid');
      expect(redeemed.session.canAccessParent).toBe(false);

      // Previous parent token is permanently revoked
      expect(await service.resolveSession(parentToken)).toBeNull();
      // New kid token resolves cleanly
      expect(await service.resolveSession(redeemed.token)).toMatchObject({
        kind: 'kid',
        lockedKidId: riley.id
      });
    });

    it('rate-limits brute-force device link code attempts and recovers after the rate-limit window', async () => {
      const { service, clock, parentSession } = await setupSampleFamily();
      const validLink = await service.createDeviceLinkCode(parentSession);

      // 5 wrong attempts from the same client key trigger rate limiting
      for (let i = 0; i < 5; i++) {
        await expect(
          service.redeemDeviceLinkCode('000000', undefined, { rateLimitKey: 'ip:10.0.0.1' })
        ).rejects.toMatchObject({
          name: 'FamilyServiceError',
          code: 'device_link_invalid'
        });
      }

      // 6th attempt is blocked even with a valid code
      await expect(
        service.redeemDeviceLinkCode(validLink.code, undefined, { rateLimitKey: 'ip:10.0.0.1' })
      ).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'rate_limited'
      });

      // A different rate-limit key is unaffected; or once window elapses the original key recovers
      clock.advanceMs(15 * 60 * 1000);
      const freshLink = await service.createDeviceLinkCode(parentSession);
      const redeemed = await service.redeemDeviceLinkCode(freshLink.code, undefined, {
        rateLimitKey: 'ip:10.0.0.1'
      });
      expect(redeemed.session.kind).toBe('kid');
    });

    it('replaces the Parent session with a Family board session and supports revoking devices', async () => {
      const { service, parentToken, parentSession } = await setupSampleFamily();

      // Create a second parent session so we can revoke devices later
      const dadToken = await issueEmulatorGoogleIdToken({
        email: 'dad@family.org',
        displayName: 'Jordan'
      });
      const dadSignIn = await service.signInWithGoogle(dadToken, { label: 'Jordan Phone' });

      // Convert Alex's phone into a Family board
      const boardResult = await service.markDeviceAsFamilyBoard(parentSession, {
        label: 'Fridge Tablet'
      });

      expect(boardResult.session).toMatchObject({
        kind: 'board',
        memberId: null,
        lockedKidId: null,
        activeMemberId: null,
        activeMemberRole: null,
        parentUnlockedAt: null,
        canAccessParent: false,
        label: 'Fridge Tablet'
      });

      // Old parent token is revoked immediately
      expect(await service.resolveSession(parentToken)).toBeNull();
      // Stale parent session cannot perform parent actions
      await expect(service.createDeviceLinkCode(parentSession)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'unauthenticated'
      });
      // Un-unlocked board session cannot perform parent actions
      await expect(service.markDeviceAsFamilyBoard(boardResult.session)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });

      // Jordan revokes the Family board device
      const revoked = await service.revokeDevice(dadSignIn.session, boardResult.session.sessionId);
      expect(revoked).toEqual({ revoked: true, isCurrent: false });
      expect(await service.resolveSession(boardResult.token)).toBeNull();

      // Revoking nonexistent session returns not_found
      await expect(
        service.revokeDevice(dadSignIn.session, 'no-such-session')
      ).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'not_found'
      });
    });
  });

  describe('profile switching, PIN verification, lockouts, and board idle timeout', () => {
    it('enforces Parent phone rules: switches to Kids and back without PIN, rejects other Parents, and gates parent actions while viewing a Kid', async () => {
      const { service, parentSession, parent, riley, sam } = await setupSampleFamily();

      // Co-parent joins the family
      const dadToken = await issueEmulatorGoogleIdToken({
        email: 'dad@family.org',
        displayName: 'Jordan'
      });
      const dadSignIn = await service.signInWithGoogle(dadToken);
      const coParentId = dadSignIn.session.memberId!;

      // Parent phone shows own parent + active kids (not co-parent)
      const visible = await service.listVisibleProfiles(parentSession);
      expect(visible.map((p) => p.id).sort()).toEqual([parent.id, riley.id, sam.id].sort());

      // Switch to Riley without PIN
      const asRiley = await service.switchProfile(parentSession, riley.id);
      expect(asRiley).toMatchObject({
        kind: 'parent',
        memberId: parent.id,
        activeMemberId: riley.id,
        activeMemberRole: 'kid',
        canAccessParent: false
      });

      // Parent actions are blocked while actively viewing a Kid profile
      await expect(service.createDeviceLinkCode(asRiley)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });

      // Switch back to own parent without PIN
      const backToParent = await service.switchProfile(asRiley, parent.id);
      expect(backToParent).toMatchObject({
        kind: 'parent',
        memberId: parent.id,
        activeMemberId: parent.id,
        activeMemberRole: 'parent',
        canAccessParent: true
      });

      // Cannot switch to co-parent on Alex's phone
      await expect(service.switchProfile(backToParent, coParentId)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden',
        switchRejectionReason: 'forbidden_other_parent'
      });
    });

    it('enforces Family board PIN rules, 5-minute parent idle lockout, and lockBoard', async () => {
      const { service, clock, parentSession, parent, riley } = await setupSampleFamily();
      const board = await service.markDeviceAsFamilyBoard(parentSession);

      // Board shows all active kids and parents
      const visible = await service.listVisibleProfiles(board.session);
      expect(visible.map((p) => p.id).sort()).toContain(parent.id);
      expect(visible.map((p) => p.id).sort()).toContain(riley.id);

      // Kid profile on board requires kid PIN
      await expect(service.switchProfile(board.session, riley.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'pin_required'
      });
      await expect(service.switchProfile(board.session, riley.id, '9999')).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'invalid_pin'
      });

      const asRiley = await service.switchProfile(board.session, riley.id, '4321');
      expect(asRiley).toMatchObject({
        kind: 'board',
        activeMemberId: riley.id,
        activeMemberRole: 'kid',
        parentUnlockedAt: null,
        canAccessParent: false
      });

      // Parent profile on board requires parent PIN and records parentUnlockedAt
      const unlocked = await service.switchProfile(asRiley, parent.id, '1234');
      expect(unlocked).toMatchObject({
        kind: 'board',
        activeMemberId: parent.id,
        activeMemberRole: 'parent',
        parentUnlockedAt: clock.now().toISOString(),
        canAccessParent: true
      });

      // Parent action succeeds while within 5 minutes and non-/api/rev resolveSession refreshes idle timer
      clock.advanceMs(BOARD_PARENT_IDLE_TIMEOUT_MS - 1000);
      const stillUnlocked = await service.resolveSession(board.token);
      expect(stillUnlocked?.canAccessParent).toBe(true);
      expect(stillUnlocked?.parentUnlockedAt).toBe(clock.now().toISOString());
      const link = await service.createDeviceLinkCode(stillUnlocked);
      expect(link.code).toMatch(/^[0-9]{6}$/);

      // 1 second later is NOT timed out because active activity refreshed parentUnlockedAt
      clock.advanceMs(1000);
      const refreshedCheck = await service.resolveSession(board.token, { touch: false });
      expect(refreshedCheck).not.toBeNull();
      // Read-only polling ({ touch: false }) does NOT refresh parentUnlockedAt:
      // advancing 5 full minutes idle from the last active refresh locks parent out
      clock.advanceMs(BOARD_PARENT_IDLE_TIMEOUT_MS - 1000);
      await expect(service.createDeviceLinkCode(unlocked)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });
      const afterTimeout = await service.resolveSession(board.token);
      expect(afterTimeout).toMatchObject({
        kind: 'board',
        activeMemberId: null,
        activeMemberRole: null,
        parentUnlockedAt: null,
        canAccessParent: false
      });

      // Re-unlock parent, then lockBoard explicitly returns to board view
      const reUnlocked = await service.switchProfile(afterTimeout, parent.id, '1234');
      expect(reUnlocked.canAccessParent).toBe(true);
      const locked = await service.lockBoard(reUnlocked);
      expect(locked).toMatchObject({
        kind: 'board',
        activeMemberId: null,
        activeMemberRole: null,
        parentUnlockedAt: null,
        canAccessParent: false
      });

      // Switching from unlocked parent to kid clears parentUnlockedAt
      const unlockedAgain = await service.switchProfile(locked, parent.id, '1234');
      const switchedToKid = await service.switchProfile(unlockedAgain, riley.id, '4321');
      expect(switchedToKid).toMatchObject({
        kind: 'board',
        activeMemberId: riley.id,
        activeMemberRole: 'kid',
        parentUnlockedAt: null,
        canAccessParent: false
      });
    });

    it('enforces Kid device rules (unlocked and locked) and never allows Parent profiles', async () => {
      const { service, parentSession, parent, riley, sam } = await setupSampleFamily();

      // Unlocked kid device
      const unlockedLink = await service.createDeviceLinkCode(parentSession);
      const unlockedKidDevice = await service.redeemDeviceLinkCode(unlockedLink.code);

      const visibleUnlocked = await service.listVisibleProfiles(unlockedKidDevice.session);
      expect(visibleUnlocked.map((p) => p.id).sort()).toEqual([riley.id, sam.id].sort());

      // Never allows switching to parent even with valid parent PIN
      await expect(
        service.switchProfile(unlockedKidDevice.session, parent.id, '1234')
      ).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden',
        switchRejectionReason: 'forbidden_parent_on_kid_device'
      });

      // Switching to Riley requires Riley's PIN
      await expect(
        service.switchProfile(unlockedKidDevice.session, riley.id)
      ).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'pin_required'
      });
      const asRiley = await service.switchProfile(unlockedKidDevice.session, riley.id, '4321');
      expect(asRiley).toMatchObject({
        kind: 'kid',
        activeMemberId: riley.id,
        activeMemberRole: 'kid',
        canAccessParent: false
      });

      // Re-selecting already-active Riley requires no PIN; switching to Sam requires Sam's PIN
      const stillRiley = await service.switchProfile(asRiley, riley.id);
      expect(stillRiley.activeMemberId).toBe(riley.id);
      await expect(service.switchProfile(asRiley, sam.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'pin_required'
      });
      const asSam = await service.switchProfile(asRiley, sam.id, '5678');
      expect(asSam.activeMemberId).toBe(sam.id);

      // Locked kid device (locked to Riley)
      const lockedLink = await service.createDeviceLinkCode(parentSession, {
        lockedKidId: riley.id
      });
      const lockedKidDevice = await service.redeemDeviceLinkCode(lockedLink.code);

      const visibleLocked = await service.listVisibleProfiles(lockedKidDevice.session);
      expect(visibleLocked.map((p) => p.id)).toEqual([riley.id]);

      await expect(
        service.switchProfile(lockedKidDevice.session, sam.id, '5678')
      ).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden',
        switchRejectionReason: 'locked_to_other_kid'
      });
      await expect(
        service.switchProfile(lockedKidDevice.session, parent.id, '1234')
      ).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden',
        switchRejectionReason: 'forbidden_parent_on_kid_device'
      });

      // lockBoard is forbidden on non-board sessions
      await expect(service.lockBoard(lockedKidDevice.session)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });
    });

    it('enforces escalating per-profile PIN lockouts (5 -> 5 min, 10 -> 1 hour, 15 -> permanent) and resets failures on success', async () => {
      const { service, clock, parentSession, riley, sam } = await setupSampleFamily();
      const board = await service.markDeviceAsFamilyBoard(parentSession);

      // Sam fails 3 times, then enters right PIN -> resets pinFails to 0
      for (let i = 1; i <= 3; i++) {
        await expect(service.switchProfile(board.session, sam.id, '0000')).rejects.toMatchObject({
          name: 'FamilyServiceError',
          code: 'invalid_pin',
          pinLockout: { locked: false, attempts: i }
        });
      }
      const samSuccess = await service.switchProfile(board.session, sam.id, '5678');
      expect(samSuccess.activeMemberId).toBe(sam.id);
      // Next failure starts back at attempt 1
      await expect(service.switchProfile(board.session, sam.id, '0000')).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'invalid_pin',
        pinLockout: { locked: false, attempts: 1 }
      });

      // Riley fails 4 times -> invalid_pin; 5th failure -> 5-minute temporary lock
      for (let i = 1; i <= 4; i++) {
        await expect(service.switchProfile(board.session, riley.id, '0000')).rejects.toMatchObject({
          name: 'FamilyServiceError',
          code: 'invalid_pin',
          pinLockout: { locked: false, attempts: i }
        });
      }
      await expect(service.switchProfile(board.session, riley.id, '0000')).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'pin_locked',
        pinLockout: { locked: true, reason: 'temporary', attempts: 5 }
      });

      // During 5-minute lockout, even the RIGHT PIN is rejected without incrementing attempts
      clock.advanceMs(PIN_LOCKOUT_FIVE_MIN_MS - 1000);
      await expect(service.switchProfile(board.session, riley.id, '4321')).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'pin_locked',
        pinLockout: { locked: true, reason: 'temporary', attempts: 5 }
      });

      // After 5 minutes: failures 6..9 -> invalid_pin; failure 10 -> 1-hour temporary lock
      clock.advanceMs(1000);
      for (let i = 6; i <= 9; i++) {
        await expect(service.switchProfile(board.session, riley.id, '0000')).rejects.toMatchObject({
          name: 'FamilyServiceError',
          code: 'invalid_pin',
          pinLockout: { locked: false, attempts: i }
        });
      }
      await expect(service.switchProfile(board.session, riley.id, '0000')).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'pin_locked',
        pinLockout: { locked: true, reason: 'temporary', attempts: 10 }
      });

      // Still locked 59m59s later
      clock.advanceMs(PIN_LOCKOUT_ONE_HOUR_MS - 1000);
      await expect(service.switchProfile(board.session, riley.id, '4321')).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'pin_locked',
        pinLockout: { locked: true, reason: 'temporary', attempts: 10 }
      });

      // After 1 hour: failures 11..14 -> invalid_pin; failure 15 -> permanent lockout
      clock.advanceMs(1000);
      for (let i = 11; i <= 14; i++) {
        await expect(service.switchProfile(board.session, riley.id, '0000')).rejects.toMatchObject({
          name: 'FamilyServiceError',
          code: 'invalid_pin',
          pinLockout: { locked: false, attempts: i }
        });
      }
      await expect(service.switchProfile(board.session, riley.id, '0000')).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'pin_locked',
        pinLockout: { locked: true, reason: 'permanent', attempts: 15 }
      });

      // Even 24 hours later, permanent lockout stays locked even with correct PIN
      clock.advanceMs(24 * 60 * 60 * 1000);
      await expect(service.switchProfile(board.session, riley.id, '4321')).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'pin_locked',
        pinLockout: { locked: true, reason: 'permanent', attempts: 15 }
      });
    });
  });

  describe('Family settings, member management, archival/deletion, export, and access control', () => {
    it('returns sanitized Family settings with failed PIN counts, lockout status, allowlisted parents, devices, and belt ladder', async () => {
      const { service, parentSession, riley } = await setupSampleFamily();

      // Create a board device and cause 5 wrong PIN attempts on Riley
      const dadToken = await issueEmulatorGoogleIdToken({
        email: 'dad@family.org',
        displayName: 'Jordan'
      });
      const dadSignIn = await service.signInWithGoogle(dadToken, { label: 'Jordan Phone' });
      const board = await service.markDeviceAsFamilyBoard(dadSignIn.session, {
        label: 'Kitchen Board'
      });

      for (let i = 0; i < 5; i++) {
        await expect(service.switchProfile(board.session, riley.id, '0000')).rejects.toThrow();
      }

      const settings = await service.getFamilySettings(parentSession);

      expect(settings.family.name).toBe('The Smiths');
      expect(settings.family.timezone).toBe('America/Los_Angeles');
      expect(settings.allowlistedParentEmails).toEqual(['mom@family.org', 'dad@family.org']);
      expect(settings.beltLadder).toHaveLength(8);
      expect(settings.archivedMembers).toEqual([]);

      const rileyView = settings.activeMembers.find((m) => m.id === riley.id);
      expect(rileyView).toMatchObject({
        id: riley.id,
        name: 'Riley',
        pinFails: 5,
        pinLockout: { locked: true, reason: 'temporary', attempts: 5 }
      });

      // Never expose pinHash or tokenHash anywhere in settings
      for (const member of settings.activeMembers) {
        expect('pinHash' in member).toBe(false);
      }
      expect(settings.devices).toHaveLength(2);
      const currentDevice = settings.devices.find((d) => d.id === parentSession.sessionId);
      const boardDevice = settings.devices.find((d) => d.id === board.session.sessionId);
      expect(currentDevice?.isCurrent).toBe(true);
      expect(boardDevice).toMatchObject({
        id: board.session.sessionId,
        kind: 'board',
        label: 'Kitchen Board',
        isCurrent: false
      });
      for (const device of settings.devices) {
        expect('tokenHash' in device).toBe(false);
      }
    });

    it('adds a Kid, updates members, and clears PIN lockout when a Parent resets a PIN', async () => {
      const { service, clock, parentSession, riley } = await setupSampleFamily();

      const revBefore = (await service.getRevision()).rev;
      const newKid = await service.addKid(parentSession, {
        name: 'Casey',
        age: 6,
        color: 'berry',
        avatar: '🦊',
        pin: '2468'
      });

      expect(newKid).toMatchObject({
        role: 'kid',
        name: 'Casey',
        age: 6,
        color: 'berry',
        avatar: '🦊',
        hasPin: true
      });
      expect('pinHash' in newKid).toBe(false);
      expect((await service.getRevision()).rev).toBe(revBefore + 1);

      // Permanently lock Riley with 15 failed PIN attempts on a board
      const dadToken = await issueEmulatorGoogleIdToken({ email: 'dad@family.org' });
      const dadSignIn = await service.signInWithGoogle(dadToken);
      const board = await service.markDeviceAsFamilyBoard(dadSignIn.session);

      for (let i = 1; i <= 15; i++) {
        if (i === 6) clock.advanceMs(PIN_LOCKOUT_FIVE_MIN_MS);
        if (i === 11) clock.advanceMs(PIN_LOCKOUT_ONE_HOUR_MS);
        await expect(service.switchProfile(board.session, riley.id, '0000')).rejects.toThrow();
      }
      await expect(service.switchProfile(board.session, riley.id, '4321')).rejects.toMatchObject({
        code: 'pin_locked',
        pinLockout: { locked: true, reason: 'permanent', attempts: 15 }
      });

      // Parent updates Riley's profile and resets PIN -> clears failures and permanent lock
      const revBeforeUpdate = (await service.getRevision()).rev;
      const updatedRiley = await service.updateMember(parentSession, riley.id, {
        name: 'Riley M.',
        age: null,
        color: 'teal',
        avatar: '🚀',
        pin: '9876',
        celebrationsOn: false
      });

      expect(updatedRiley).toMatchObject({
        id: riley.id,
        name: 'Riley M.',
        color: 'teal',
        avatar: '🚀',
        celebrationsOn: false,
        pinFails: 0,
        pinLockedUntil: null,
        pinLockedPermanent: false,
        pinLockout: { locked: false, attempts: 0 }
      });
      expect(updatedRiley.age).toBeUndefined();
      expect('pinHash' in updatedRiley).toBe(false);
      expect((await service.getRevision()).rev).toBe(revBeforeUpdate + 1);

      // Old PIN fails, new PIN immediately works on the board!
      await expect(service.switchProfile(board.session, riley.id, '4321')).rejects.toMatchObject({
        code: 'invalid_pin'
      });
      const switched = await service.switchProfile(board.session, riley.id, '9876');
      expect(switched.activeMemberId).toBe(riley.id);
    });

    it('archives a Kid (revoking locked Kid sessions) and permanently deletes an archived Kid with all their records', async () => {
      const { service, parentSession, parent, riley, sam } = await setupSampleFamily();
      const db = getTestFirestore();

      // Cannot archive a Parent
      await expect(service.archiveKid(parentSession, parent.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'conflict'
      });

      // Cannot permanently delete an active (un-archived) Kid
      await expect(
        service.permanentlyDeleteArchivedKid(parentSession, riley.id)
      ).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'conflict'
      });

      // Create a locked Kid device for Riley and seed records across collections for both kids
      const rileyLink = await service.createDeviceLinkCode(parentSession, {
        lockedKidId: riley.id
      });
      const rileyDevice = await service.redeemDeviceLinkCode(rileyLink.code);
      const unusedRileyLink = await service.createDeviceLinkCode(parentSession, {
        lockedKidId: riley.id
      });

      await Promise.all([
        db
          .collection('chores')
          .doc('chore-riley-only')
          .set({
            name: 'Feed gecko',
            icon: '🦎',
            rewardCents: 50,
            enabled: true,
            mode: 'each',
            kidIds: [riley.id],
            repeat: 'daily',
            days: []
          }),
        db
          .collection('chores')
          .doc('chore-shared')
          .set({
            name: 'Take out trash',
            icon: '🗑️',
            rewardCents: 100,
            enabled: true,
            mode: 'race',
            kidIds: [riley.id, sam.id],
            repeat: 'daily',
            days: []
          }),
        db.collection('completions').doc(`c1_${riley.id}_2026-06-15`).set({
          kidId: riley.id,
          status: 'approved'
        }),
        db.collection('completions').doc(`c1_${sam.id}_2026-06-15`).set({
          kidId: sam.id,
          status: 'approved'
        }),
        db.collection('ledger').doc(`comp_${riley.id}_1`).set({
          kidId: riley.id,
          amountCents: 50
        }),
        db.collection('ledger').doc(`comp_${sam.id}_1`).set({
          kidId: sam.id,
          amountCents: 50
        }),
        db.collection('goals').doc('goal-riley').set({ kidId: riley.id, name: 'Bike' }),
        db.collection('days').doc(`${riley.id}_2026-06-14`).set({ kidId: riley.id, perfect: true }),
        db.collection('celebrations').doc('cel-riley').set({ kidId: riley.id, kind: 'badge' })
      ]);

      // Archive Riley -> keeps history, revokes locked kid device, moves to archivedMembers
      const revBeforeArchive = (await service.getRevision()).rev;
      const archived = await service.archiveKid(parentSession, riley.id);
      expect(archived.archivedAt).toBe('2026-06-15T12:00:00.000Z');
      expect((await service.getRevision()).rev).toBe(revBeforeArchive + 1);

      expect(await service.resolveSession(rileyDevice.token)).toBeNull();
      await expect(service.redeemDeviceLinkCode(unusedRileyLink.code)).rejects.toMatchObject({
        code: 'device_link_invalid'
      });

      const settingsAfterArchive = await service.getFamilySettings(parentSession);
      expect(settingsAfterArchive.activeMembers.some((m) => m.id === riley.id)).toBe(false);
      expect(settingsAfterArchive.archivedMembers.some((m) => m.id === riley.id)).toBe(true);
      // History is preserved while archived
      expect((await db.collection('ledger').doc(`comp_${riley.id}_1`).get()).exists).toBe(true);

      // Permanently delete archived Riley -> deletes all Riley records, keeps Sam's intact
      const revBeforeDelete = (await service.getRevision()).rev;
      await service.permanentlyDeleteArchivedKid(parentSession, riley.id);
      expect((await service.getRevision()).rev).toBe(revBeforeDelete + 1);

      const settingsAfterDelete = await service.getFamilySettings(parentSession);
      expect(settingsAfterDelete.archivedMembers.some((m) => m.id === riley.id)).toBe(false);
      expect((await db.collection('members').doc(riley.id).get()).exists).toBe(false);
      expect((await db.collection('chores').doc('chore-riley-only').get()).exists).toBe(false);
      const sharedChore = await db.collection('chores').doc('chore-shared').get();
      expect(sharedChore.data()).toMatchObject({ kidIds: [sam.id], mode: 'each' });
      expect(
        (await db.collection('completions').doc(`c1_${riley.id}_2026-06-15`).get()).exists
      ).toBe(false);
      expect((await db.collection('ledger').doc(`comp_${riley.id}_1`).get()).exists).toBe(false);
      expect((await db.collection('goals').doc('goal-riley').get()).exists).toBe(false);
      expect((await db.collection('days').doc(`${riley.id}_2026-06-14`).get()).exists).toBe(false);
      expect((await db.collection('celebrations').doc('cel-riley').get()).exists).toBe(false);

      // Sibling Sam's records are untouched
      expect((await db.collection('completions').doc(`c1_${sam.id}_2026-06-15`).get()).exists).toBe(
        true
      );
      expect((await db.collection('ledger').doc(`comp_${sam.id}_1`).get()).exists).toBe(true);
    });

    it('updates Family time zone and belt ladder with validation and atomic rev increments', async () => {
      const { service, parentSession } = await setupSampleFamily();

      await expect(
        service.updateFamilyTimezone(parentSession, 'Invalid/Zone')
      ).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'validation_error'
      });

      const rev1 = (await service.getRevision()).rev;
      const updatedTz = await service.updateFamilyTimezone(parentSession, 'America/New_York');
      expect(updatedTz.timezone).toBe('America/New_York');
      expect(updatedTz.rev).toBe(rev1 + 1);

      const customLadder = cloneDefaultBeltLadder();
      customLadder[1].minPerfectDays = 5;
      customLadder[2].minPerfectDays = 15;

      const updatedLadder = await service.updateBeltLadder(parentSession, customLadder);
      expect(updatedLadder.beltLadder[1].minPerfectDays).toBe(5);
      expect(updatedLadder.rev).toBe(rev1 + 2);

      // Invalid belt ladder (non-increasing) is rejected without bumping rev
      const badLadder = cloneDefaultBeltLadder();
      badLadder[2].minPerfectDays = badLadder[1].minPerfectDays;
      await expect(service.updateBeltLadder(parentSession, badLadder)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'validation_error'
      });
      expect((await service.getRevision()).rev).toBe(rev1 + 2);
    });

    it('exports complete Family JSON data while omitting pinHash, tokenHash, and codeHash', async () => {
      const { service, parentSession } = await setupSampleFamily();
      await service.createDeviceLinkCode(parentSession);

      const exported = await service.exportFamilyData(parentSession);

      expect(exported.exportedAt).toBe('2026-06-15T12:00:00.000Z');
      expect(exported.family?.name).toBe('The Smiths');
      expect(exported.members).toHaveLength(3);
      expect(exported.sessions).toHaveLength(1);
      expect(exported.deviceLinks).toHaveLength(1);

      const serialized = JSON.stringify(exported);
      expect(serialized).not.toContain('pinHash');
      expect(serialized).not.toContain('tokenHash');
      expect(serialized).not.toContain('codeHash');
      expect(serialized).not.toContain('$argon2id$');
    });

    it('rejects Kid sessions and un-unlocked Family board sessions on every Parent-only command and query', async () => {
      const { service, parentSession, riley } = await setupSampleFamily();

      const kidLink = await service.createDeviceLinkCode(parentSession, { lockedKidId: riley.id });
      const kidDevice = await service.redeemDeviceLinkCode(kidLink.code);

      const dadToken = await issueEmulatorGoogleIdToken({ email: 'dad@family.org' });
      const dadSignIn = await service.signInWithGoogle(dadToken);
      const boardDevice = await service.markDeviceAsFamilyBoard(dadSignIn.session);

      const customLadder = cloneDefaultBeltLadder();
      const nonParentSessions = [kidDevice.session, boardDevice.session];

      for (const nonParent of nonParentSessions) {
        await expect(service.getFamilySettings(nonParent)).rejects.toMatchObject({
          code: 'forbidden'
        });
        await expect(
          service.addKid(nonParent, { name: 'Nope', color: 'ember', pin: '1234' })
        ).rejects.toMatchObject({ code: 'forbidden' });
        await expect(
          service.updateMember(nonParent, riley.id, { name: 'Hacked' })
        ).rejects.toMatchObject({ code: 'forbidden' });
        await expect(service.archiveKid(nonParent, riley.id)).rejects.toMatchObject({
          code: 'forbidden'
        });
        await expect(
          service.permanentlyDeleteArchivedKid(nonParent, riley.id)
        ).rejects.toMatchObject({ code: 'forbidden' });
        await expect(service.updateFamilyTimezone(nonParent, 'UTC')).rejects.toMatchObject({
          code: 'forbidden'
        });
        await expect(service.updateBeltLadder(nonParent, customLadder)).rejects.toMatchObject({
          code: 'forbidden'
        });
        await expect(service.exportFamilyData(nonParent)).rejects.toMatchObject({
          code: 'forbidden'
        });
        await expect(service.createDeviceLinkCode(nonParent)).rejects.toMatchObject({
          code: 'forbidden'
        });
        await expect(service.markDeviceAsFamilyBoard(nonParent)).rejects.toMatchObject({
          code: 'forbidden'
        });
        await expect(
          service.revokeDevice(nonParent, parentSession.sessionId)
        ).rejects.toMatchObject({ code: 'forbidden' });
      }
    });

    it('hashes and verifies PINs with default production argon2id parameters when no override is passed', async () => {
      const clock = createFakeClock('2026-06-15T12:00:00.000Z');
      const store = createFamilyStore(getTestFirestore());
      const googleVerifier = createGoogleIdTokenVerifier({
        auth: getTestAuth(),
        allowlist: ['mom@family.org']
      });
      const service = createFamilyService({
        store,
        clock,
        googleVerifier
      });

      const momToken = await issueEmulatorGoogleIdToken({ email: 'mom@family.org' });
      const signedIn = await service.signInWithGoogle(momToken);
      const setup = await service.completeSetup(signedIn.session, {
        familyName: 'Production Params Family',
        timezone: 'UTC',
        parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '7391' },
        kids: []
      });

      const stored = await store.getMember(setup.parent.id);
      expect(stored?.pinHash).toContain('$argon2id$v=19$m=19456,t=2,p=1$');

      const board = await service.markDeviceAsFamilyBoard(setup.session);
      const unlocked = await service.switchProfile(board.session, setup.parent.id, '7391');
      expect(unlocked.canAccessParent).toBe(true);
    });

    it('counts concurrent wrong PIN attempts transactionally without undercounting or clearing lockout', async () => {
      const { service, store, parentSession, riley } = await setupSampleFamily();
      const board = await service.markDeviceAsFamilyBoard(parentSession);

      // Fire 6 concurrent wrong PIN attempts -> at least 5 must be counted and lockout preserved
      const outcomes = await Promise.allSettled(
        Array.from({ length: 6 }, () => service.switchProfile(board.session, riley.id, '0000'))
      );

      expect(outcomes.every((o) => o.status === 'rejected')).toBe(true);
      const updatedRiley = await store.getMember(riley.id);
      expect(updatedRiley?.pinFails).toBe(5);
      expect(updatedRiley?.pinLockedUntil).not.toBeNull();

      // Correct PIN must now be rejected with pin_locked until the 5-minute lockout expires
      await expect(service.switchProfile(board.session, riley.id, '4321')).rejects.toMatchObject({
        code: 'pin_locked'
      });
    });

    it('deduplicates concurrent first sign-ins for the same co-parent email atomically', async () => {
      const { service, store } = await setupSampleFamily();

      const dadToken = await issueEmulatorGoogleIdToken({
        email: 'dad@family.org',
        displayName: 'Jordan'
      });

      const [first, second] = await Promise.all([
        service.signInWithGoogle(dadToken),
        service.signInWithGoogle(dadToken)
      ]);

      expect(first.session.memberId).not.toBeNull();
      expect(first.session.memberId).toBe(second.session.memberId);

      const allMembers = await store.listMembers({ includeArchived: true });
      const dadProfiles = allMembers.filter((m) => m.email === 'dad@family.org');
      expect(dadProfiles).toHaveLength(1);
    });

    it('immediately denies and invalidates parent sessions when email is removed from PARENT_EMAILS', async () => {
      const { service, store, clock, parentToken } = await setupSampleFamily();

      // Simulate redeploy with mom@family.org removed from PARENT_EMAILS
      const narrowedService = createFamilyService({
        store,
        clock,
        defaultTimezone: 'America/Los_Angeles',
        googleVerifier: createGoogleIdTokenVerifier({
          auth: getTestAuth(),
          allowlist: ['dad@family.org']
        }),
        allowlistedParentEmails: ['dad@family.org'],
        pinHashParams: FAST_TEST_PIN_PARAMS
      });

      // Read-only poll ({ touch: false }) denies removed parent immediately
      expect(await narrowedService.resolveSession(parentToken, { touch: false })).toBeNull();
      // Full resolveSession invalidates and deletes the session
      expect(await narrowedService.resolveSession(parentToken)).toBeNull();
      // Session doc has been deleted from Firestore
      expect(await service.resolveSession(parentToken)).toBeNull();
    });

    it('rejects a matching PIN transactionally if a concurrent wrong attempt locks the profile or PIN changes mid-flight', async () => {
      const { service, clock, store, parentSession, riley } = await setupSampleFamily();
      const { code } = await service.createDeviceLinkCode(parentSession);
      const kidDevice = await service.redeemDeviceLinkCode(code);

      // Accumulate 4 failures first
      for (let i = 0; i < 4; i++) {
        await expect(
          service.switchProfile(kidDevice.session, riley.id, '0000')
        ).rejects.toMatchObject({ code: 'invalid_pin' });
      }

      // Simulate a concurrent 5th wrong attempt locking the member while a matching verify is in flight
      const racingStore = {
        ...store,
        async getMember(memberId: string) {
          const snapshot = await store.getMember(memberId);
          if (memberId === riley.id) {
            await store.recordMemberPinFailure(riley.id, clock.now().toISOString());
          }
          return snapshot;
        }
      };

      const racingService = createFamilyService({
        store: racingStore,
        clock,
        allowlistedParentEmails: ['mom@family.org'],
        pinHashParams: FAST_TEST_PIN_PARAMS
      });

      await expect(
        racingService.switchProfile(kidDevice.session, riley.id, '4321')
      ).rejects.toMatchObject({
        code: 'pin_locked',
        pinLockout: { locked: true, reason: 'temporary', attempts: 5 }
      });

      // Lockout remains intact in Firestore (was NOT cleared by the racing correct attempt)
      const persisted = await store.getMember(riley.id);
      expect(persisted?.pinFails).toBe(5);
      expect(persisted?.pinLockedUntil).not.toBeNull();
      // And the session was NOT switched to Riley
      const currentSession = await service.resolveSession(kidDevice.token, { touch: false });
      expect(currentSession?.activeMemberId).toBeNull();
    });

    it('rejects a matching PIN atomically without updating session if PIN changes before commit', async () => {
      const { service, clock, store, parentSession, riley } = await setupSampleFamily();
      const { code } = await service.createDeviceLinkCode(parentSession);
      const kidDevice = await service.redeemDeviceLinkCode(code);

      // Simulate parent changing Riley's PIN while Riley's old PIN is being verified
      const racingStore = {
        ...store,
        async getMember(memberId: string) {
          const snapshot = await store.getMember(memberId);
          if (memberId === riley.id) {
            await service.updateMember(parentSession, riley.id, { pin: '9999' });
          }
          return snapshot;
        }
      };

      const racingService = createFamilyService({
        store: racingStore,
        clock,
        allowlistedParentEmails: ['mom@family.org'],
        pinHashParams: FAST_TEST_PIN_PARAMS
      });

      await expect(
        racingService.switchProfile(kidDevice.session, riley.id, '4321')
      ).rejects.toMatchObject({ code: 'invalid_pin' });

      // Session remains unswitched because PIN confirmation and session update share one transaction
      const currentSession = await service.resolveSession(kidDevice.token, { touch: false });
      expect(currentSession?.activeMemberId).toBeNull();
    });

    it('rejects a matching PIN atomically if the session expires before transaction commit', async () => {
      const { service, clock, store, parentSession, riley } = await setupSampleFamily();
      const { code } = await service.createDeviceLinkCode(parentSession);
      const kidDevice = await service.redeemDeviceLinkCode(code);

      await expect(
        service.switchProfile(kidDevice.session, riley.id, '0000')
      ).rejects.toMatchObject({ code: 'invalid_pin' });

      const racingStore = {
        ...store,
        async getMember(memberId: string) {
          const snapshot = await store.getMember(memberId);
          if (memberId === riley.id) {
            const sessions = await store.listSessions();
            const kidSess = sessions.find((s) => s.id === kidDevice.session.sessionId)!;
            await store.updateSession(kidSess.tokenHash, {
              expiresAt: new Date(clock.now().getTime() - 1000).toISOString()
            });
          }
          return snapshot;
        }
      };

      const racingService = createFamilyService({
        store: racingStore,
        clock,
        allowlistedParentEmails: ['mom@family.org'],
        pinHashParams: FAST_TEST_PIN_PARAMS
      });

      await expect(
        racingService.switchProfile(kidDevice.session, riley.id, '4321')
      ).rejects.toMatchObject({ code: 'unauthenticated' });

      expect(await store.getSessionById(kidDevice.session.sessionId)).toBeNull();
      expect(await service.resolveSession(kidDevice.token, { touch: false })).toBeNull();
      const persisted = await store.getMember(riley.id);
      expect(persisted?.pinFails).toBe(1);
    });

    it('keeps newly issued kid session when post-redemption rate-limit cleanup fails transiently', async () => {
      const { service, clock, store, parentSession, riley } = await setupSampleFamily();
      const { code } = await service.createDeviceLinkCode(parentSession, {
        lockedKidId: riley.id
      });

      const flakyCleanupService = createFamilyService({
        store: {
          ...store,
          async resetRateLimit() {
            throw new Error('transient firestore cleanup failure');
          }
        },
        clock,
        allowlistedParentEmails: ['mom@family.org'],
        pinHashParams: FAST_TEST_PIN_PARAMS
      });

      const redeemed = await flakyCleanupService.redeemDeviceLinkCode(code, null, {
        rateLimitKey: '198.51.100.77'
      });
      expect(redeemed.token.length).toBeGreaterThan(20);
      expect(redeemed.session.kind).toBe('kid');
      expect(redeemed.session.activeMemberId).toBe(riley.id);
    });
  });

  describe('per-Kid Allowance settings', () => {
    it('lets Parents enable, update, and turn Off a Kid allowance, bumping rev and round-tripping via exportFamilyData', async () => {
      const { service, parentSession, riley, sam } = await setupSampleFamily();

      const initialRev = (await service.getRevision()).rev;
      const initialSettings = await service.getFamilySettings(parentSession);
      const initialRiley = initialSettings.activeMembers.find((m) => m.id === riley.id);
      expect(initialRiley?.allowance).toEqual({ cents: 0 });
      expect('payday' in (initialRiley?.allowance ?? {})).toBe(false);

      // Enable $5.00 every Friday (weekday 5)
      const enabled = await service.updateKidAllowance(parentSession, riley.id, {
        cents: 500,
        payday: 5
      });
      expect(enabled.allowance).toEqual({ cents: 500, payday: 5 });
      expect((await service.getRevision()).rev).toBe(initialRev + 1);

      const settingsAfterEnable = await service.getFamilySettings(parentSession);
      expect(settingsAfterEnable.activeMembers.find((m) => m.id === riley.id)?.allowance).toEqual({
        cents: 500,
        payday: 5
      });
      expect(settingsAfterEnable.activeMembers.find((m) => m.id === sam.id)?.allowance).toEqual({
        cents: 0
      });

      // Round-trip through sanitized JSON export
      const exportedAfterEnable = JSON.parse(
        JSON.stringify(await service.exportFamilyData(parentSession))
      ) as {
        members: Array<{ id: string; allowance: { cents: number; payday?: number } }>;
      };
      expect(exportedAfterEnable.members.find((m) => m.id === riley.id)?.allowance).toEqual({
        cents: 500,
        payday: 5
      });

      // Update to $12.50 every Sunday (weekday 0)
      const updated = await service.updateKidAllowance(parentSession, riley.id, {
        cents: 1250,
        payday: 0
      });
      expect(updated.allowance).toEqual({ cents: 1250, payday: 0 });
      expect((await service.getRevision()).rev).toBe(initialRev + 2);

      // Disable (Off)
      const disabled = await service.updateKidAllowance(parentSession, riley.id, {
        cents: 0
      });
      expect(disabled.allowance).toEqual({ cents: 0 });
      expect('payday' in disabled.allowance).toBe(false);
      expect((await service.getRevision()).rev).toBe(initialRev + 3);

      const settingsAfterOff = await service.getFamilySettings(parentSession);
      const rileyAfterOff = settingsAfterOff.activeMembers.find((m) => m.id === riley.id);
      expect(rileyAfterOff?.allowance).toEqual({ cents: 0 });
      expect('payday' in (rileyAfterOff?.allowance ?? {})).toBe(false);

      const exportedAfterOff = JSON.parse(
        JSON.stringify(await service.exportFamilyData(parentSession))
      ) as {
        members: Array<{ id: string; allowance: { cents: number; payday?: number } }>;
      };
      const exportedRileyOff = exportedAfterOff.members.find((m) => m.id === riley.id);
      expect(exportedRileyOff?.allowance).toEqual({ cents: 0 });
      expect('payday' in (exportedRileyOff?.allowance ?? {})).toBe(false);
    });

    it('rejects invalid amounts, missing or invalid payday, and invalid or archived targets', async () => {
      const { service, parentSession, parent, riley } = await setupSampleFamily();

      // Empty kidId
      await expect(
        service.updateKidAllowance(parentSession, '   ', { cents: 500, payday: 5 })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });

      // Negative, non-integer, NaN, and excessive cents
      for (const badCents of [-1, -500, 12.5, Number.NaN, 100_001, 10_000_000]) {
        await expect(
          service.updateKidAllowance(parentSession, riley.id, { cents: badCents, payday: 5 })
        ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });
      }

      // Enabling (cents > 0) without payday
      await expect(
        service.updateKidAllowance(parentSession, riley.id, { cents: 500 })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });
      await expect(
        service.updateKidAllowance(parentSession, riley.id, { cents: 500, payday: null })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });

      // Invalid weekday values
      for (const badDay of [-1, 7, 2.5, Number.NaN, '5' as unknown as number]) {
        await expect(
          service.updateKidAllowance(parentSession, riley.id, {
            cents: 500,
            payday: badDay as never
          })
        ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });
      }
      await expect(
        service.updateKidAllowance(parentSession, riley.id, {
          cents: 0,
          payday: 7 as never
        })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });

      // Non-existent member -> not_found
      await expect(
        service.updateKidAllowance(parentSession, 'missing-kid', { cents: 500, payday: 5 })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'not_found' });

      // Parent target -> validation_error
      await expect(
        service.updateKidAllowance(parentSession, parent.id, { cents: 500, payday: 5 })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });

      // Archived kid -> conflict
      await service.archiveKid(parentSession, riley.id);
      await expect(
        service.updateKidAllowance(parentSession, riley.id, { cents: 500, payday: 5 })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'conflict' });
    });

    it('enforces Parent-only role access and rejects Kid and locked-board sessions', async () => {
      const { service, parentSession, parent, riley } = await setupSampleFamily();

      // Unauthenticated -> unauthenticated
      await expect(
        service.updateKidAllowance(null, riley.id, { cents: 500, payday: 5 })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'unauthenticated' });

      // Kid device session -> forbidden
      const { code } = await service.createDeviceLinkCode(parentSession, {
        lockedKidId: riley.id
      });
      const kidDevice = await service.redeemDeviceLinkCode(code);
      await expect(
        service.updateKidAllowance(kidDevice.session, riley.id, { cents: 500, payday: 5 })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'forbidden' });

      // Parent currently switched to Kid view -> forbidden
      const parentAsKid = await service.switchProfile(parentSession, riley.id);
      await expect(
        service.updateKidAllowance(parentAsKid, riley.id, { cents: 500, payday: 5 })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'forbidden' });

      // Locked Family board -> forbidden, unlocked Family board -> allowed
      const parentBack = await service.switchProfile(parentAsKid, parent.id);
      const board = await service.markDeviceAsFamilyBoard(parentBack);
      await expect(
        service.updateKidAllowance(board.session, riley.id, { cents: 500, payday: 5 })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'forbidden' });

      const unlockedBoard = await service.switchProfile(board.session, parent.id, '1234');
      const updated = await service.updateKidAllowance(unlockedBoard, riley.id, {
        cents: 750,
        payday: 1
      });
      expect(updated.allowance).toEqual({ cents: 750, payday: 1 });
    });
  });
});
