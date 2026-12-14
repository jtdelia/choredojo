<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import type { Pathname } from '$app/types';
  import { DEFAULT_ACCENT_COLOR } from '$lib/appearance';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { lockBoardRequest, switchProfileRequest } from '$lib/profile-actions';
  import type { ClientProfile } from '$lib/types';
  import type { LayoutData } from './$types';
  import type { Component, Snippet } from 'svelte';

  type PinEntrySheetModule = typeof import('$lib/components/PinEntrySheet.svelte');
  type ProfileSwitcherSheetModule = typeof import('$lib/components/ProfileSwitcherSheet.svelte');

  // Lazy-loaded modal sheets so Kid Home initial JS stays strictly under the 100 KB budget.
  const loadPinEntrySheet = (): Promise<PinEntrySheetModule> =>
    import('$lib/components/PinEntrySheet.svelte');
  const loadProfileSwitcherSheet = (): Promise<ProfileSwitcherSheetModule> =>
    import('$lib/components/ProfileSwitcherSheet.svelte');

  let { data, children }: { data: LayoutData; children: Snippet } = $props();

  let PinEntrySheetComponent = $state<Component<{
    open: boolean;
    profile: ClientProfile | null;
  }> | null>(null);
  let ProfileSwitcherSheetComponent = $state<Component<{
    open: boolean;
    session: NonNullable<LayoutData['session']>;
    profiles: LayoutData['profiles'];
  }> | null>(null);

  let switcherOpen = $state(false);
  let pinOpen = $state(false);
  let pinTarget = $state<ClientProfile | null>(null);
  let pickerError = $state<string | null>(null);
  let busy = $state(false);

  async function openProfileSwitcher(): Promise<void> {
    if (!ProfileSwitcherSheetComponent) {
      const mod = await loadProfileSwitcherSheet();
      ProfileSwitcherSheetComponent = mod.default;
    }
    switcherOpen = true;
  }

  async function openPinSheet(profile: ClientProfile): Promise<void> {
    pinTarget = profile;
    if (!PinEntrySheetComponent) {
      const mod = await loadPinEntrySheet();
      PinEntrySheetComponent = mod.default;
    }
    pinOpen = true;
  }

  const activeAccent = $derived(data.activeProfile?.color ?? DEFAULT_ACCENT_COLOR);
  const canSwitchProfiles = $derived(
    data.session !== null &&
      (data.session.kind === 'parent' ||
        data.session.kind === 'board' ||
        (data.session.kind === 'kid' &&
          data.session.lockedKidId === null &&
          data.profiles.length > 1))
  );

  const navItems = [
    { href: '/home', label: 'Home' },
    { href: '/progress', label: 'Progress' },
    { href: '/wallet', label: 'Wallet' }
  ] as const;

  function isActiveNav(href: string): boolean {
    const pathname = page.url.pathname;
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  async function handleBackToBoard(): Promise<void> {
    if (busy) {
      return;
    }
    busy = true;
    const result = await lockBoardRequest();
    busy = false;
    if (result.ok) {
      await goto(resolve(result.redirectTo as Pathname), { invalidateAll: true });
    }
  }

  async function handlePickKid(profile: ClientProfile): Promise<void> {
    pickerError = null;
    if (profile.pinRequired) {
      await openPinSheet(profile);
      return;
    }

    busy = true;
    const result = await switchProfileRequest(profile.id);
    busy = false;
    if (result.ok) {
      await goto(resolve(result.redirectTo as Pathname), { invalidateAll: true });
    } else if (result.code === 'pin_required') {
      await openPinSheet(profile);
    } else {
      pickerError = result.error;
    }
  }
</script>

<div
  data-testid="kid-shell"
  data-accent={activeAccent}
  data-typography="kid"
  class="min-h-dvh bg-canvas font-kid text-ink"
>
  <div class="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col">
    <header class="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur">
      <div class="flex items-center justify-between gap-3 px-4 py-3">
        <div class="flex min-w-0 items-center gap-3">
          {#if data.activeProfile}
            <MemberAvatar
              avatar={data.activeProfile.avatar}
              color={data.activeProfile.color}
              size="sm"
              solid
            />
            <div class="min-w-0">
              <p class="truncate text-base font-bold text-ink">{data.activeProfile.name}</p>
              <p class="truncate text-xs text-ink-muted">
                {data.family?.name ?? 'ChoreDojo'}
              </p>
            </div>
          {:else}
            <div class="min-w-0">
              <p class="truncate text-base font-bold text-ink">
                {data.family?.name ?? 'ChoreDojo'}
              </p>
              <p class="text-xs text-ink-muted">Choose your profile</p>
            </div>
          {/if}
        </div>

        <div class="flex items-center gap-2">
          {#if data.session?.kind === 'board'}
            <button
              type="button"
              disabled={busy}
              onclick={handleBackToBoard}
              class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface-subtle px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Board
            </button>
          {/if}

          {#if canSwitchProfiles}
            <button
              type="button"
              onclick={() => {
                void openProfileSwitcher();
              }}
              aria-label="Switch profile"
              class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-accent/30 bg-accent-soft px-3 py-2 text-xs font-semibold text-accent-strong transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Switch
            </button>
          {/if}
        </div>
      </div>

      {#if data.session?.kind === 'board'}
        <div
          class="border-t border-border bg-accent-soft/60 px-4 py-1.5 text-center text-xs font-medium text-accent-strong"
        >
          Family board returns automatically after 2 minutes idle.
        </div>
      {/if}
    </header>

    <main class="flex-1 px-4 pt-5 pb-24">
      {#if !data.activeProfile && data.session?.kind === 'kid'}
        <section class="space-y-4">
          <header>
            <h1 class="text-2xl font-bold tracking-tight text-ink">Who is using ChoreDojo?</h1>
            <p class="mt-1 text-sm text-ink-secondary">
              Tap your profile and enter your PIN to get started.
            </p>
          </header>

          {#if pickerError}
            <div
              role="alert"
              class="rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
            >
              {pickerError}
            </div>
          {/if}

          <div class="grid grid-cols-1 gap-3">
            {#each data.profiles as profile (profile.id)}
              <button
                type="button"
                disabled={busy}
                onclick={() => handlePickKid(profile)}
                data-accent={profile.color}
                class="flex min-h-[68px] w-full items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-left shadow-sm transition-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span class="flex items-center gap-3">
                  <MemberAvatar avatar={profile.avatar} color={profile.color} size="md" solid />
                  <span>
                    <span class="block text-base font-bold text-ink">{profile.name}</span>
                    <span class="block text-xs text-ink-muted">
                      {profile.pinLockout.locked ? 'Locked · Ask a parent' : 'Tap to unlock'}
                    </span>
                  </span>
                </span>
                <span
                  class="rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-strong"
                >
                  Open
                </span>
              </button>
            {/each}
          </div>
        </section>
      {:else}
        {@render children()}
      {/if}
    </main>

    <nav
      aria-label="Kid navigation"
      class="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 backdrop-blur"
    >
      <div class="mx-auto grid w-full max-w-[480px] grid-cols-3 gap-1 px-2 py-1.5">
        {#each navItems as item (item.href)}
          {@const active = isActiveNav(item.href)}
          <a
            href={resolve(item.href)}
            aria-current={active ? 'page' : undefined}
            class={`inline-flex min-h-[48px] items-center justify-center rounded-xl px-2 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              active
                ? 'bg-accent text-on-accent'
                : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
            }`}
          >
            {item.label}
          </a>
        {/each}
      </div>
    </nav>
  </div>
</div>

{#if data.session && ProfileSwitcherSheetComponent}
  <ProfileSwitcherSheetComponent
    bind:open={switcherOpen}
    session={data.session}
    profiles={data.profiles}
  />
{/if}

{#if PinEntrySheetComponent}
  <PinEntrySheetComponent bind:open={pinOpen} profile={pinTarget} />
{/if}
