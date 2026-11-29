<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import { Button, Dialog } from 'bits-ui';
  import {
    formatPinLockoutMessage,
    getLivePinLockoutRemainingMs,
    isPinLockoutActiveAt
  } from '$lib/pin-lockout';
  import { switchProfileRequest } from '$lib/profile-actions';
  import type { ClientPinLockout, ClientProfile } from '$lib/types';
  import MemberAvatar from './MemberAvatar.svelte';

  interface Props {
    open: boolean;
    profile: ClientProfile | null;
    onSuccess?: () => void;
  }

  let { open = $bindable(false), profile, onSuccess }: Props = $props();

  let pin = $state('');
  let busy = $state(false);
  let errorMessage = $state<string | null>(null);
  let errorIsLockout = $state(false);
  let lockoutOverride = $state<ClientPinLockout | null>(null);
  let nowMs = $state(Date.now());

  const effectiveLockout = $derived(lockoutOverride ?? profile?.pinLockout ?? null);
  const liveRemainingMs = $derived(getLivePinLockoutRemainingMs(effectiveLockout, nowMs));
  const isLocked = $derived(isPinLockoutActiveAt(effectiveLockout, nowMs));
  const liveLockoutBanner = $derived.by(() => {
    if (!isLocked || !effectiveLockout?.locked) {
      return null;
    }
    return effectiveLockout.reason === 'temporary'
      ? formatPinLockoutMessage(effectiveLockout, liveRemainingMs)
      : formatPinLockoutMessage(effectiveLockout);
  });

  $effect(() => {
    if (!open) {
      pin = '';
      errorMessage = null;
      errorIsLockout = false;
      lockoutOverride = null;
      busy = false;
    } else {
      nowMs = Date.now();
    }
  });

  $effect(() => {
    if (
      !open ||
      !effectiveLockout ||
      !effectiveLockout.locked ||
      effectiveLockout.reason !== 'temporary'
    ) {
      return;
    }

    const currentNow = Date.now();
    nowMs = currentNow;
    const remaining = getLivePinLockoutRemainingMs(effectiveLockout, currentNow);
    if (remaining <= 0) {
      if (errorIsLockout) {
        errorMessage = null;
        errorIsLockout = false;
      }
      return;
    }

    const interval = setInterval(() => {
      const tick = Date.now();
      nowMs = tick;
      if (getLivePinLockoutRemainingMs(effectiveLockout, tick) <= 0) {
        clearInterval(interval);
        if (errorIsLockout) {
          errorMessage = null;
          errorIsLockout = false;
        }
      }
    }, 1000);

    const expiryTimer = setTimeout(() => {
      nowMs = Date.now();
      if (errorIsLockout) {
        errorMessage = null;
        errorIsLockout = false;
      }
    }, remaining + 25);

    return () => {
      clearInterval(interval);
      clearTimeout(expiryTimer);
    };
  });

  function appendDigit(digit: string): void {
    if (busy || isLocked || pin.length >= 8) {
      return;
    }
    pin = `${pin}${digit}`;
    errorMessage = null;
    errorIsLockout = false;
  }

  function handleBackspace(): void {
    if (busy || pin.length === 0) {
      return;
    }
    pin = pin.slice(0, -1);
  }

  async function handleSubmit(event?: SubmitEvent): Promise<void> {
    event?.preventDefault();
    if (!profile || busy || isLocked) {
      return;
    }

    const cleaned = pin.trim();
    if (!/^\d{4,8}$/.test(cleaned)) {
      errorMessage = 'Enter a 4 to 8 digit PIN.';
      errorIsLockout = false;
      return;
    }

    busy = true;
    errorMessage = null;
    errorIsLockout = false;

    const result = await switchProfileRequest(profile.id, cleaned);
    busy = false;

    if (result.ok) {
      open = false;
      onSuccess?.();
      await goto(resolve(result.redirectTo as Pathname), { invalidateAll: true });
      return;
    }

    pin = '';
    nowMs = Date.now();
    if (result.pinLockout) {
      lockoutOverride = result.pinLockout;
    }

    if (result.pinLockout?.locked) {
      errorIsLockout = true;
      errorMessage = formatPinLockoutMessage(result.pinLockout);
    } else if (result.code === 'invalid_pin' && result.pinLockout && !result.pinLockout.locked) {
      const nextThreshold =
        result.pinLockout.attempts < 5 ? 5 : result.pinLockout.attempts < 10 ? 10 : 15;
      const left = Math.max(1, nextThreshold - result.pinLockout.attempts);
      errorIsLockout = false;
      errorMessage = `Incorrect PIN. ${left} attempt${left === 1 ? '' : 's'} remaining before lockout.`;
    } else {
      errorIsLockout = false;
      errorMessage = result.error;
    }
  }

  const keypadRows = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9']
  ] as const;
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]" />
    <Dialog.Content
      data-accent={profile?.color ?? 'ember'}
      class="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[90dvh] w-full max-w-[480px] overflow-y-auto rounded-t-2xl border border-border bg-surface p-5 shadow-xl focus:outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
    >
      {#if profile}
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-3">
            <MemberAvatar avatar={profile.avatar} color={profile.color} size="md" solid />
            <div>
              <Dialog.Title class="text-lg font-bold text-ink">
                Enter PIN for {profile.name}
              </Dialog.Title>
              <Dialog.Description class="text-sm text-ink-secondary">
                {profile.role === 'parent'
                  ? 'Unlock parent controls with your 4–8 digit PIN.'
                  : 'Enter your 4–8 digit PIN to open your profile.'}
              </Dialog.Description>
            </div>
          </div>

          <Dialog.Close
            aria-label="Close PIN sheet"
            class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-sm font-semibold text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            ✕
          </Dialog.Close>
        </div>

        {#if liveLockoutBanner}
          <div
            role="alert"
            class="mt-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
          >
            {liveLockoutBanner}
          </div>
        {:else if errorMessage}
          <div
            role="alert"
            class="mt-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
          >
            {errorMessage}
          </div>
        {/if}

        <form onsubmit={handleSubmit} class="mt-5 space-y-4">
          <div class="space-y-1.5">
            <label for="pin-entry-input" class="block text-sm font-medium text-ink">PIN</label>
            <input
              id="pin-entry-input"
              name="pin"
              type="password"
              inputmode="numeric"
              autocomplete="one-time-code"
              minlength={4}
              maxlength={8}
              pattern="[0-9]*"
              disabled={busy || isLocked}
              bind:value={pin}
              placeholder="••••"
              class="min-h-[48px] w-full rounded-xl border border-border-strong bg-canvas px-4 py-2 text-center text-xl font-bold tracking-[0.4em] text-ink placeholder:tracking-widest placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent disabled:opacity-50"
            />
          </div>

          <div class="grid grid-cols-3 gap-2" aria-label="PIN keypad">
            {#each keypadRows as row (row.join(''))}
              {#each row as digit (digit)}
                <button
                  type="button"
                  disabled={busy || isLocked}
                  onclick={() => appendDigit(digit)}
                  class="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-border bg-surface-subtle text-lg font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
                >
                  {digit}
                </button>
              {/each}
            {/each}

            <button
              type="button"
              disabled={busy || pin.length === 0}
              onclick={handleBackspace}
              aria-label="Delete last digit"
              class="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-border bg-surface text-sm font-semibold text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
            >
              Back
            </button>

            <button
              type="button"
              disabled={busy || isLocked}
              onclick={() => appendDigit('0')}
              class="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-border bg-surface-subtle text-lg font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
            >
              0
            </button>

            <Button.Root
              type="submit"
              disabled={busy || isLocked || pin.length < 4}
              class="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-accent px-3 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? '…' : 'Unlock'}
            </Button.Root>
          </div>
        </form>
      {/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
