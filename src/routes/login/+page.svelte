<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
  import {
    browserPopupRedirectResolver,
    connectAuthEmulator,
    getAuth,
    getRedirectResult,
    GoogleAuthProvider,
    initializeAuth,
    inMemoryPersistence,
    setPersistence,
    signInWithCredential,
    signInWithPopup,
    signInWithRedirect,
    signOut,
    type Auth
  } from 'firebase/auth';
  import { Button, Separator } from 'bits-ui';
  import {
    isStandaloneDisplayMode,
    resolveFirebaseAuthDomain,
    shouldUseRedirectForGoogleSignIn
  } from '$lib/pwa/standalone';
  import type { PageData } from './$types';

  const FIREBASE_CLIENT_APP_NAME = 'choredojo-client';

  let { data }: { data: PageData } = $props();

  let busy = $state(false);
  let errorMessage = $state<string | null>(null);
  let emulatorEmail = $state('');
  let emulatorName = $state('');
  let emulatorConnected = false;

  async function getClientFirebaseAuth(): Promise<Auth> {
    const config = data.firebaseConfig;
    if (!config.configured) {
      throw new Error('Google sign-in is not configured on this server.');
    }

    const authDomain = resolveFirebaseAuthDomain({
      mode: config.mode,
      authDomain: config.authDomain,
      protocol: typeof window !== 'undefined' ? window.location.protocol : undefined,
      host: typeof window !== 'undefined' ? window.location.host : undefined
    });

    const existing = getApps().find((app) => app.name === FIREBASE_CLIENT_APP_NAME);
    const app: FirebaseApp =
      existing ??
      initializeApp(
        {
          apiKey: config.apiKey,
          authDomain,
          projectId: config.projectId,
          appId: config.appId
        },
        FIREBASE_CLIENT_APP_NAME
      );

    let auth: Auth;
    try {
      auth = initializeAuth(app, {
        persistence: inMemoryPersistence,
        popupRedirectResolver: browserPopupRedirectResolver
      });
    } catch {
      auth = getAuth(app);
    }

    if (config.mode === 'emulator' && !emulatorConnected) {
      connectAuthEmulator(auth, config.emulatorUrl, { disableWarnings: true });
      emulatorConnected = true;
    }
    await setPersistence(auth, inMemoryPersistence);
    return auth;
  }

  async function exchangeIdTokenForSession(auth: Auth, idToken: string): Promise<void> {
    let redirectTo: string;
    try {
      const response = await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idToken })
      });

      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        redirectTo?: string;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(payload.error || 'Could not sign in with that Google account.');
      }

      redirectTo = payload.redirectTo || '/manage/approve';
    } finally {
      await signOut(auth).catch(() => {});
    }

    await goto(resolve(redirectTo as Pathname), {
      invalidateAll: true
    });
  }

  async function handleGoogleSignIn(): Promise<void> {
    if (busy || !data.firebaseConfig.configured) {
      return;
    }

    busy = true;
    errorMessage = null;

    try {
      const auth = await getClientFirebaseAuth();
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });

      if (
        shouldUseRedirectForGoogleSignIn({
          mode: data.firebaseConfig.mode,
          isStandalone: isStandaloneDisplayMode()
        })
      ) {
        await signInWithRedirect(auth, provider);
        return;
      }

      try {
        const credential = await signInWithPopup(auth, provider);
        const idToken = await credential.user.getIdToken();
        await exchangeIdTokenForSession(auth, idToken);
      } catch (popupError) {
        await signOut(auth).catch(() => {});
        const code =
          typeof popupError === 'object' && popupError !== null && 'code' in popupError
            ? String((popupError as { code: unknown }).code)
            : '';

        if (
          code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment'
        ) {
          await signInWithRedirect(auth, provider);
          return;
        }
        if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
          return;
        }
        throw popupError;
      }
    } catch (error) {
      errorMessage =
        error instanceof Error ? error.message : 'Unable to sign in with Google right now.';
    } finally {
      busy = false;
    }
  }

  async function handleEmulatorSignIn(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy || data.firebaseConfig.mode !== 'emulator') {
      return;
    }

    const email = emulatorEmail.trim();
    if (!email) {
      errorMessage = 'Enter a parent email address to sign in with the local Auth emulator.';
      return;
    }

    busy = true;
    errorMessage = null;

    try {
      const auth = await getClientFirebaseAuth();
      const credential = GoogleAuthProvider.credential(
        JSON.stringify({
          sub: `google-${email.toLowerCase()}`,
          email,
          email_verified: true,
          name: emulatorName.trim() || email.split('@')[0] || 'Parent'
        })
      );
      let idToken: string;
      try {
        const signedIn = await signInWithCredential(auth, credential);
        idToken = await signedIn.user.getIdToken();
      } catch (credError) {
        await signOut(auth).catch(() => {});
        throw credError;
      }
      await exchangeIdTokenForSession(auth, idToken);
    } catch (error) {
      errorMessage =
        error instanceof Error ? error.message : 'Unable to complete emulator sign-in.';
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    if (!data.firebaseConfig.configured) {
      return;
    }

    void (async () => {
      let auth: Auth | null = null;
      try {
        auth = await getClientFirebaseAuth();
        const redirectResult = await getRedirectResult(auth);
        if (redirectResult) {
          busy = true;
          const idToken = await redirectResult.user.getIdToken();
          await exchangeIdTokenForSession(auth, idToken);
        }
      } catch (error) {
        if (auth) {
          await signOut(auth).catch(() => {});
        }
        errorMessage = error instanceof Error ? error.message : 'Unable to finish Google sign-in.';
      } finally {
        busy = false;
      }
    })();
  });
</script>

<svelte:head>
  <title>Sign in · ChoreDojo</title>
</svelte:head>

<main class="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col justify-center px-5 py-10">
  <section class="rounded-2xl border border-border bg-surface p-6 shadow-sm">
    <p
      class="inline-flex items-center rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold tracking-wide text-accent"
    >
      Parent sign-in
    </p>

    <h1 class="mt-4 text-3xl font-bold tracking-tight text-ink">ChoreDojo</h1>

    <p class="mt-2 text-base leading-relaxed text-ink-secondary">
      Sign in with an allowlisted parent Google account to manage chores, approvals, and family
      devices.
    </p>

    {#if errorMessage}
      <div
        role="alert"
        class="mt-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
      >
        {errorMessage}
      </div>
    {/if}

    <div class="mt-6 space-y-3">
      {#if data.firebaseConfig.configured}
        <Button.Root
          type="button"
          disabled={busy}
          onclick={handleGoogleSignIn}
          class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Signing in…' : 'Sign in with Google'}
        </Button.Root>
      {:else}
        <div
          class="rounded-xl border border-status-warning/30 bg-status-warning-soft px-3.5 py-3 text-sm text-status-warning"
        >
          Google sign-in is not configured yet. Configure Firebase Auth in <code>.env</code> and run
          <code>make deploy</code>.
        </div>
      {/if}
    </div>

    {#if data.firebaseConfig.mode === 'emulator'}
      <Separator.Root class="my-6 h-px w-full bg-border" />

      <form onsubmit={handleEmulatorSignIn} class="space-y-3" aria-label="Local emulator sign-in">
        <p class="text-xs font-semibold tracking-wide text-ink-muted uppercase">
          Local Auth emulator sign-in
        </p>

        <div class="space-y-1.5">
          <label for="emulator-email" class="block text-sm font-medium text-ink">
            Parent Google email
          </label>
          <input
            id="emulator-email"
            name="email"
            type="email"
            required
            autocomplete="email"
            bind:value={emulatorEmail}
            placeholder="parent@example.com"
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
        </div>

        <div class="space-y-1.5">
          <label for="emulator-name" class="block text-sm font-medium text-ink">
            Display name <span class="font-normal text-ink-muted">(optional)</span>
          </label>
          <input
            id="emulator-name"
            name="name"
            type="text"
            autocomplete="name"
            bind:value={emulatorName}
            placeholder="Alex"
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
        </div>

        <Button.Root
          type="submit"
          disabled={busy}
          class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-border-strong bg-surface-subtle px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Signing in…' : 'Sign in via emulator'}
        </Button.Root>
      </form>
    {/if}

    <Separator.Root class="my-6 h-px w-full bg-border" />

    <div class="space-y-2 text-center">
      <p class="text-sm text-ink-secondary">Setting up a kid device with a 6-digit link code?</p>
      <a
        href={resolve('/join' as Pathname)}
        class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Link a kid device
      </a>
    </div>
  </section>
</main>
