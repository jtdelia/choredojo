<script lang="ts">
  import { Dialog } from 'bits-ui';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import PinEntrySheet from '$lib/components/PinEntrySheet.svelte';
  import type { ClientProfile } from '$lib/types';
  import type { LayoutData } from '../$types';

  let { data }: { data: LayoutData } = $props();

  const kids = $derived(data.profiles.filter((profile) => profile.role === 'kid'));
  const parents = $derived(data.profiles.filter((profile) => profile.role === 'parent'));

  let pinOpen = $state(false);
  let pinTarget = $state<ClientProfile | null>(null);
  let parentPickerOpen = $state(false);

  function openPinFor(profile: ClientProfile): void {
    pinTarget = profile;
    parentPickerOpen = false;
    pinOpen = true;
  }

  function handleParentUnlockClick(): void {
    if (parents.length === 1) {
      openPinFor(parents[0]);
      return;
    }
    parentPickerOpen = true;
  }
</script>

<svelte:head>
  <title>Family board · ChoreDojo</title>
</svelte:head>

<div class="flex min-h-dvh flex-col bg-canvas text-ink">
  <header class="border-b border-border bg-surface px-4 py-4 sm:px-6">
    <div class="mx-auto flex w-full max-w-6xl items-center justify-between gap-4">
      <div class="min-w-0">
        <p class="text-xs font-semibold tracking-wide text-accent uppercase">Family board</p>
        <h1 class="truncate text-2xl font-bold tracking-tight text-ink">
          {data.family?.name ?? 'ChoreDojo'}
        </h1>
      </div>

      {#if parents.length > 0}
        <button
          type="button"
          onclick={handleParentUnlockClick}
          class="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-border-strong bg-surface-subtle px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Parent unlock
        </button>
      {/if}
    </div>
  </header>

  <main class="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-6 sm:px-6">
    {#if kids.length === 0}
      <div
        class="mx-auto my-auto max-w-md rounded-2xl border border-border bg-surface p-6 text-center shadow-sm"
      >
        <p class="text-lg font-semibold text-ink">No active kids yet</p>
        <p class="mt-2 text-sm text-ink-secondary">
          Unlock as a parent to add kids in Family settings.
        </p>
      </div>
    {:else}
      <p class="mb-4 text-sm text-ink-secondary">
        Tap a kid to enter their PIN and open their profile. Profiles return here automatically
        after 2 minutes idle.
      </p>

      <div
        class="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-4 md:grid md:grid-cols-2 md:overflow-visible lg:grid-cols-3"
      >
        {#each kids as kid (kid.id)}
          <article
            data-accent={kid.color}
            class="flex w-[260px] shrink-0 snap-start flex-col justify-between rounded-2xl border border-border bg-surface p-5 shadow-sm md:w-auto"
          >
            <div class="space-y-4">
              <div class="flex items-center gap-3">
                <MemberAvatar avatar={kid.avatar} color={kid.color} size="lg" solid />
                <div class="min-w-0">
                  <h2 class="truncate text-xl font-bold text-ink">{kid.name}</h2>
                  {#if kid.age !== undefined}
                    <p class="text-xs text-ink-muted">Age {kid.age}</p>
                  {/if}
                </div>
              </div>

              <div
                class="rounded-xl bg-accent-soft px-3.5 py-2.5 text-sm font-medium text-accent-strong"
              >
                {#if kid.pinLockout.locked}
                  Profile locked · Ask a parent to reset PIN
                {:else}
                  Ready for today's chores
                {/if}
              </div>
            </div>

            <button
              type="button"
              onclick={() => openPinFor(kid)}
              class="mt-5 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Open {kid.name}
            </button>
          </article>
        {/each}
      </div>
    {/if}
  </main>
</div>

<Dialog.Root bind:open={parentPickerOpen}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]" />
    <Dialog.Content
      class="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[80dvh] w-full max-w-[480px] overflow-y-auto rounded-t-2xl border border-border bg-surface p-5 shadow-xl focus:outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
    >
      <div class="flex items-start justify-between gap-3">
        <div>
          <Dialog.Title class="text-lg font-bold text-ink">Choose parent profile</Dialog.Title>
          <Dialog.Description class="text-sm text-ink-secondary">
            Select your parent profile and enter your PIN to unlock parent controls.
          </Dialog.Description>
        </div>

        <Dialog.Close
          aria-label="Close parent picker"
          class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-sm font-semibold text-ink-secondary hover:bg-surface-subtle hover:text-ink"
        >
          ✕
        </Dialog.Close>
      </div>

      <ul class="mt-4 space-y-2">
        {#each parents as parent (parent.id)}
          <li>
            <button
              type="button"
              onclick={() => openPinFor(parent)}
              class="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-left transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span class="flex items-center gap-3">
                <MemberAvatar avatar={parent.avatar} color={parent.color} size="sm" solid />
                <span class="text-sm font-semibold text-ink">{parent.name}</span>
              </span>
              <span class="text-xs font-semibold text-accent">Enter PIN</span>
            </button>
          </li>
        {/each}
      </ul>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<PinEntrySheet bind:open={pinOpen} profile={pinTarget} />
