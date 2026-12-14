export interface StandaloneWindowLike {
  navigator?: {
    standalone?: boolean;
    userAgent?: string;
  };
  matchMedia?: (query: string) => { matches: boolean };
}

export function isStandaloneDisplayMode(
  win: StandaloneWindowLike | null | undefined = typeof window !== 'undefined' ? window : null
): boolean {
  if (!win) {
    return false;
  }

  if (win.navigator?.standalone === true) {
    return true;
  }

  return win.matchMedia?.('(display-mode: standalone)').matches === true;
}

export interface ResolveFirebaseAuthDomainInput {
  mode: 'firebase' | 'emulator' | 'unconfigured';
  authDomain: string;
  protocol?: string;
  host?: string;
}

export function resolveFirebaseAuthDomain(input: ResolveFirebaseAuthDomainInput): string {
  if (input.mode === 'firebase' && input.protocol === 'https:' && input.host) {
    return input.host;
  }

  return input.authDomain;
}

export function shouldUseRedirectForGoogleSignIn(input: {
  mode: 'firebase' | 'emulator' | 'unconfigured';
  isStandalone: boolean;
}): boolean {
  return input.mode === 'firebase' && input.isStandalone;
}
