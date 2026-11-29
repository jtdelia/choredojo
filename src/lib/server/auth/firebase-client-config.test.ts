import { describe, expect, it } from 'vitest';
import { getPublicFirebaseConfig } from './firebase-client-config';

describe('getPublicFirebaseConfig', () => {
  it('returns production config when PUBLIC_FIREBASE_* variables are configured', () => {
    const config = getPublicFirebaseConfig({
      NODE_ENV: 'production',
      PUBLIC_FIREBASE_API_KEY: 'AIzaTestKey',
      PUBLIC_FIREBASE_AUTH_DOMAIN: 'family-123.firebaseapp.com',
      PUBLIC_FIREBASE_PROJECT_ID: 'family-123',
      PUBLIC_FIREBASE_APP_ID: '1:123:web:abc'
    });

    expect(config).toEqual({
      configured: true,
      mode: 'firebase',
      apiKey: 'AIzaTestKey',
      authDomain: 'family-123.firebaseapp.com',
      projectId: 'family-123',
      appId: '1:123:web:abc',
      emulatorUrl: null
    });
  });

  it('returns emulator config when FIREBASE_AUTH_EMULATOR_HOST is set outside production', () => {
    const config = getPublicFirebaseConfig({
      NODE_ENV: 'development',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      GOOGLE_CLOUD_PROJECT: 'demo-choredojo'
    });

    expect(config).toEqual({
      configured: true,
      mode: 'emulator',
      apiKey: 'demo-api-key',
      authDomain: 'demo-choredojo.firebaseapp.com',
      projectId: 'demo-choredojo',
      appId: '1:000000000000:web:demo',
      emulatorUrl: 'http://127.0.0.1:9099'
    });
  });

  it('still returns emulator config during local preview with FIREBASE_AUTH_EMULATOR_HOST pointing to loopback', () => {
    const config = getPublicFirebaseConfig({
      NODE_ENV: 'production',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      GOOGLE_CLOUD_PROJECT: 'demo-choredojo'
    });

    expect(config.mode).toBe('emulator');
    expect(config.emulatorUrl).toBe('http://127.0.0.1:9099');
  });

  it('ignores non-loopback FIREBASE_AUTH_EMULATOR_HOST values', () => {
    const config = getPublicFirebaseConfig({
      FIREBASE_AUTH_EMULATOR_HOST: 'evil.example.com:9099'
    });

    expect(config).toEqual({
      configured: false,
      mode: 'unconfigured',
      apiKey: null,
      authDomain: null,
      projectId: null,
      appId: null,
      emulatorUrl: null
    });
  });

  it('returns unconfigured when neither emulator nor Firebase web env vars are set', () => {
    expect(getPublicFirebaseConfig({})).toEqual({
      configured: false,
      mode: 'unconfigured',
      apiKey: null,
      authDomain: null,
      projectId: null,
      appId: null,
      emulatorUrl: null
    });
  });
});
