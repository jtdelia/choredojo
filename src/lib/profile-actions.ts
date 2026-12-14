import type { ClientPinLockout, ClientSession } from './types';

export type ProfileSwitchResult =
  | {
      ok: true;
      session: ClientSession;
      redirectTo: string;
    }
  | {
      ok: false;
      error: string;
      code?: string;
      pinLockout?: ClientPinLockout;
    };

export type LockBoardResult =
  | {
      ok: true;
      redirectTo: string;
    }
  | {
      ok: false;
      error: string;
    };

export async function switchProfileRequest(
  targetMemberId: string,
  pin?: string
): Promise<ProfileSwitchResult> {
  try {
    const response = await fetch('/api/profile/switch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(pin !== undefined ? { targetMemberId, pin } : { targetMemberId })
    });

    const payload = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      session?: ClientSession;
      redirectTo?: string;
      error?: string;
      code?: string;
      pinLockout?: ClientPinLockout;
    };

    if (response.ok && payload.ok && payload.session) {
      return {
        ok: true,
        session: payload.session,
        redirectTo: payload.redirectTo || '/home'
      };
    }

    return {
      ok: false,
      error: payload.error || 'Could not switch profile.',
      code: payload.code,
      pinLockout: payload.pinLockout
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach ChoreDojo. Check your connection and try again.'
    };
  }
}

export async function lockBoardRequest(): Promise<LockBoardResult> {
  try {
    const response = await fetch('/api/profile/lock-board', {
      method: 'POST',
      headers: { accept: 'application/json' }
    });

    const payload = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      redirectTo?: string;
      error?: string;
    };

    if (response.ok && payload.ok) {
      return {
        ok: true,
        redirectTo: payload.redirectTo || '/board'
      };
    }

    return {
      ok: false,
      error: payload.error || 'Could not return to the family board.'
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach ChoreDojo. Check your connection and try again.'
    };
  }
}

export async function touchBoardActivityRequest(): Promise<{
  ok: boolean;
  parentUnlocked?: boolean;
  activeMemberId?: string | null;
}> {
  try {
    const response = await fetch('/api/profile/touch-board', {
      method: 'POST',
      headers: { accept: 'application/json' }
    });

    if (!response.ok) {
      return { ok: false };
    }

    const payload = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      parentUnlocked?: boolean;
      activeMemberId?: string | null;
    };
    return {
      ok: Boolean(payload.ok),
      parentUnlocked: payload.parentUnlocked,
      activeMemberId: payload.activeMemberId
    };
  } catch {
    return { ok: false };
  }
}

export async function logoutRequest(): Promise<{ redirectTo: string }> {
  try {
    const response = await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { accept: 'application/json' }
    });
    const payload = (await response.json().catch(() => ({}))) as { redirectTo?: string };
    return { redirectTo: payload.redirectTo || '/login' };
  } catch {
    return { redirectTo: '/login' };
  }
}
