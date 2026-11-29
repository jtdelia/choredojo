import { describe, expect, it } from 'vitest';
import { createFamilyService } from './family-service';
import { probeFamilyStatus } from './health';
import type { FamilyStore } from './store';
import { createFakeClock } from './testing/clock';

describe('probeFamilyStatus', () => {
  it('resolves with Family status when the store responds before the timeout', async () => {
    const store: Pick<FamilyStore, 'getFamily'> = {
      async getFamily() {
        return null;
      }
    };
    const service = createFamilyService({
      store,
      clock: createFakeClock('2026-06-15T12:00:00Z'),
      defaultTimezone: 'UTC'
    });

    await expect(probeFamilyStatus(service, 50)).resolves.toEqual({
      setupNeeded: true,
      family: null,
      timezone: 'UTC',
      localDay: '2026-06-15'
    });
  });

  it('rejects when the store hangs past the configured timeout', async () => {
    const hangingStore: Pick<FamilyStore, 'getFamily'> = {
      getFamily() {
        return new Promise(() => {});
      }
    };
    const service = createFamilyService({
      store: hangingStore,
      clock: createFakeClock('2026-06-15T12:00:00Z')
    });

    await expect(probeFamilyStatus(service, 15)).rejects.toThrow(/timed out/i);
  });
});
