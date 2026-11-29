<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import { Dialog, Separator } from 'bits-ui';
  import { lockBoardRequest, logoutRequest, switchProfileRequest } from '$lib/profile-actions';
  import type { ClientProfile, ClientSession } from '$lib/types';
  import MemberAvatar from './MemberAvatar.svelte';
  import PinEntrySheet from './PinEntrySheet.svelte';

  interface Props {
    open: boolean;
    session: ClientSession;
    profiles: readonly ClientProfile[];
  }

  let { open = $bindable(false), session, profiles }: Props = $props();

  let busyProfileId = $state<string | null>(null);
  let busyAction = $state<'lock-board' | 'logout' | null>(null);
  let errorMessage = $state<string | null>(null);
  let pinTarget = $state<ClientProfile | null>(null);
  let pinOpen = $state(false);

  $effect(() => {
    if (!open) {
      errorMessage = null;
      busyProfileId = null;
      busyAction = null;
    }
  });

  async function selectProfile(profile: ClientProfile): Promise<void> {
    if (busyProfileId || busyAction) {
      return;
    }

    if (profile.isActive) {
      open = false;
      return;
    }

    errorMessage = null;

    if (profile.pinRequired) {
      pinTarget = profile;
      open = false;
      pinOpen = true;
      return;
    }

    busyProfileId = profile.id;
    const result = await switchProfileRequest(profile.id);
    busyProfileId = null;

    if (result.ok) {
      open = false;
      await goto(resolve(result.redirectTo as Pathname), { invalidateAll: true });
      return;
    }

    if (result.code === 'pin_required') {
      pinTarget = profile;
      open = false;
      pinOpen = true;
      return;
    }

    errorMessage = result.error;
  }

  async function handleBackToBoard(): Promise<void> {
    if (busyAction) {
      return;
    }
    busyAction = 'lock-board';
    errorMessage = null;
    const result = await lockBoardRequest();
    busyAction = null;

    if (result.ok) {
      open = false;
      await goto(resolve(result.redirectTo as Pathname), { invalidateAll: true });
    } else {
      errorMessage = result.error;
    }
  }

  async function handleSignOut(): Promise<void> {
    if (busyAction) {
      return;
    }
    busyAction = 'logout';
    const result = await logoutRequest();
    busyAction = null;
    open = false;
    await goto(resolve(result.redirectTo as Pathname), { invalidateAll: true });
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]" />
    <Dialog.Content
      class="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[85dvh] w-full max-w-[480px] overflow-y-auto rounded-t-2xl border border-border bg-surface p-5 shadow-xl focus:outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
    >
      <div class="flex items-start justify-between gap-3">
        <div>
          <Dialog.Title class="text-lg font-bold text-ink">Switch profile</Dialog.Title>
          <Dialog.Description class="text-sm text-ink-secondary">
            Choose who is using ChoreDojo on this device.
          </Dialog.Description>
        </div>

        <Dialog.Close
          aria-label="Close profile switcher"
          class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-sm font-semibold text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          ✕
        </Dialog.Close>
      </div>

      {#if errorMessage}
        <div
          role="alert"
          class="mt-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
        >
          {errorMessage}
        </div>
      {/if}

      <ul class="mt-4 space-y-2" aria-label="Available profiles">
        {#each profiles as profile (profile.id)}
          <li>
            <button
              type="button"
              disabled={busyProfileId !== null || busyAction !== null}
              onclick={() => selectProfile(profile)}
              class={`flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 ${
                profile.isActive
                  ? 'border-accent bg-accent-soft/60'
                  : 'border-border bg-surface hover:bg-surface-subtle'
              }`}
            >
              <span class="flex min-w-0 items-center gap-3">
                <MemberAvatar
                  avatar={profile.avatar}
                  color={profile.color}
                  size="sm"
                  solid={profile.isActive}
                />
                <span class="min-w-0">
                  <span class="block truncate text-sm font-semibold text-ink">
                    {profile.name}
                  </span>
                  <span class="block text-xs text-ink-muted">
                    {profile.role === 'parent' ? 'Parent' : 'Kid'}
                    {#if profile.pinLockout.locked}
                      · Locked
                    {:else if profile.pinRequired && !profile.isActive}
                      · PIN required
                    {/if}
                  </span>
                </span>
              </span>

              <span class="shrink-0 text-xs font-semibold text-accent">
                {#if busyProfileId === profile.id}
                  Switching…
                {:else if profile.isActive}
                  Active
                {:else}
                  Open
                {/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>

      {#if session.kind === 'board' || session.kind === 'parent'}
        <Separator.Root class="my-4 h-px w-full bg-border" />
        <div class="space-y-2">
          {#if session.kind === 'board'}
            <button
              type="button"
              disabled={busyAction !== null}
              onclick={handleBackToBoard}
              class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-border-strong bg-surface-subtle px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            >
              {busyAction === 'lock-board' ? 'Returning…' : 'Return to family board'}
            </button>
          {/if}

          {#if session.kind === 'parent'}
            <button
              type="button"
              disabled={busyAction !== null}
              onclick={handleSignOut}
              class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-status-danger/30 bg-status-danger-soft px-4 py-2.5 text-sm font-semibold text-status-danger transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            >
              {busyAction === 'logout' ? 'Signing out…' : 'Sign out'}
            </button>
          {/if}
        </div>
      {/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<PinEntrySheet bind:open={pinOpen} profile={pinTarget} />
