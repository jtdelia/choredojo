import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createFamilyService } from '$lib/server/family-service';
import { createFamilyStore, disposeRuntimeAdminApp, type FamilyStore } from '$lib/server/store';
import { createFakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { GET } from './+server';

function callHealthz(locals: App.Locals = {}) {
  return GET({ locals } as Parameters<typeof GET>[0]);
}

describe('GET /healthz', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('returns 200 with minimal ok payload and no-store when Firestore is reachable before a Family exists', async () => {
    const familyService = createFamilyService({
      store: createFamilyStore(getTestFirestore()),
      clock: createFakeClock('2026-06-15T03:30:00Z'),
      defaultTimezone: 'America/Los_Angeles'
    });

    const response = await callHealthz({ familyService });

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('returns 200 once family/main exists without leaking family name, timezone, or setup state', async () => {
    await getTestFirestore().doc('family/main').set({
      name: 'The Tanakas',
      timezone: 'Asia/Tokyo',
      rev: 2
    });

    const familyService = createFamilyService({
      store: createFamilyStore(getTestFirestore()),
      clock: createFakeClock('2026-06-15T16:00:00.000Z'),
      defaultTimezone: 'UTC'
    });

    const response = await callHealthz({ familyService });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(body).toEqual({ ok: true });
    expect(JSON.stringify(body)).not.toContain('The Tanakas');
    expect(JSON.stringify(body)).not.toContain('Asia/Tokyo');
  });

  it('uses the default runtime Family service against the Firestore emulator when locals has no override', async () => {
    await getTestFirestore().doc('family/main').set({
      name: 'The Smiths',
      timezone: 'America/Los_Angeles',
      rev: 1
    });

    const response = await callHealthz({});
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(body).toEqual({ ok: true });
  });

  it('returns 503 with a safe error payload and no-store when Firestore is unreachable', async () => {
    const failingStore: Pick<FamilyStore, 'getFamily'> = {
      async getFamily() {
        throw new Error('14 UNAVAILABLE: secret-internal-host:8080 connection refused');
      }
    };
    const familyService = createFamilyService({
      store: failingStore,
      clock: createFakeClock('2026-06-15T12:00:00Z')
    });

    const response = await callHealthz({ familyService });
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(body).toEqual({
      ok: false,
      error: 'Firestore unavailable'
    });
    expect(JSON.stringify(body)).not.toContain('secret-internal-host');
    expect(JSON.stringify(body)).not.toContain('UNAVAILABLE');
  });
});
