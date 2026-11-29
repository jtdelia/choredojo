import { describe, expect, it } from 'vitest';
import { getEmulatorConfig } from './emulators';

describe('getEmulatorConfig', () => {
  it('throws when FIRESTORE_EMULATOR_HOST is not set', () => {
    expect(() =>
      getEmulatorConfig({
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099'
      })
    ).toThrow(/FIRESTORE_EMULATOR_HOST/);
  });

  it('throws when FIREBASE_AUTH_EMULATOR_HOST is not set', () => {
    expect(() =>
      getEmulatorConfig({
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080'
      })
    ).toThrow(/FIREBASE_AUTH_EMULATOR_HOST/);
  });

  it('throws when FIRESTORE_EMULATOR_HOST is missing a valid port', () => {
    expect(() =>
      getEmulatorConfig({
        FIRESTORE_EMULATOR_HOST: '127.0.0.1',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099'
      })
    ).toThrow(/FIRESTORE_EMULATOR_HOST/);
  });

  it('returns parsed host, port, and default demo project ID', () => {
    expect(
      getEmulatorConfig({
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099'
      })
    ).toEqual({
      projectId: 'demo-choredojo',
      firestoreHost: '127.0.0.1:8080',
      firestoreHostname: '127.0.0.1',
      firestorePort: 8080,
      authHost: '127.0.0.1:9099'
    });
  });

  it('prefers GCLOUD_PROJECT over GOOGLE_CLOUD_PROJECT when set', () => {
    expect(
      getEmulatorConfig({
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        GCLOUD_PROJECT: 'demo-custom',
        GOOGLE_CLOUD_PROJECT: 'demo-other'
      })
    ).toMatchObject({
      projectId: 'demo-custom'
    });
  });

  it('rejects non-loopback emulator hosts', () => {
    expect(() =>
      getEmulatorConfig({
        FIRESTORE_EMULATOR_HOST: 'example.com:8080',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099'
      })
    ).toThrow(/loopback/);

    expect(() =>
      getEmulatorConfig({
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        FIREBASE_AUTH_EMULATOR_HOST: '10.0.0.5:9099'
      })
    ).toThrow(/loopback/);
  });

  it('rejects non-demo project IDs', () => {
    expect(() =>
      getEmulatorConfig({
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        GCLOUD_PROJECT: 'prod-family-project'
      })
    ).toThrow(/demo-/);
  });
});
