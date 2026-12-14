import { describe, expect, it } from 'vitest';
import {
  isStandaloneDisplayMode,
  resolveFirebaseAuthDomain,
  shouldUseRedirectForGoogleSignIn
} from './standalone';

describe('PWA standalone mode and same-origin /__/auth/* helpers', () => {
  it('detects standalone mode via iOS navigator.standalone or display-mode media query', () => {
    expect(isStandaloneDisplayMode(null)).toBe(false);
    expect(
      isStandaloneDisplayMode({
        navigator: { standalone: true }
      })
    ).toBe(true);
    expect(
      isStandaloneDisplayMode({
        navigator: { standalone: false },
        matchMedia: (query) => ({ matches: query === '(display-mode: standalone)' })
      })
    ).toBe(true);
    expect(
      isStandaloneDisplayMode({
        navigator: { standalone: false },
        matchMedia: () => ({ matches: false })
      })
    ).toBe(false);
  });

  it('uses same-origin host for Firebase authDomain on HTTPS so /__/auth/* proxy works in standalone mode', () => {
    expect(
      resolveFirebaseAuthDomain({
        mode: 'firebase',
        authDomain: 'my-family.firebaseapp.com',
        protocol: 'https:',
        host: 'choredojo-abc.us-west1.run.app'
      })
    ).toBe('choredojo-abc.us-west1.run.app');

    // Falls back to configured authDomain on non-HTTPS local dev or emulator mode
    expect(
      resolveFirebaseAuthDomain({
        mode: 'firebase',
        authDomain: 'my-family.firebaseapp.com',
        protocol: 'http:',
        host: '127.0.0.1:4173'
      })
    ).toBe('my-family.firebaseapp.com');

    expect(
      resolveFirebaseAuthDomain({
        mode: 'emulator',
        authDomain: 'demo-choredojo.firebaseapp.com',
        protocol: 'https:',
        host: '127.0.0.1:4173'
      })
    ).toBe('demo-choredojo.firebaseapp.com');
  });

  it('prefers redirect sign-in for Firebase when running in installed standalone mode', () => {
    expect(shouldUseRedirectForGoogleSignIn({ mode: 'firebase', isStandalone: true })).toBe(true);
    expect(shouldUseRedirectForGoogleSignIn({ mode: 'firebase', isStandalone: false })).toBe(false);
    expect(shouldUseRedirectForGoogleSignIn({ mode: 'emulator', isStandalone: true })).toBe(false);
  });
});
