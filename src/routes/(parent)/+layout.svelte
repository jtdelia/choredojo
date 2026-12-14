<script lang="ts">
  import { afterNavigate, goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import type { Pathname } from '$app/types';
  import { onMount, type Snippet } from 'svelte';
  import {
    DEFERRED_COMMIT_NOTICE_EVENT,
    dismissDeferredCommitNotice,
    readDeferredCommitNotices,
    type DeferredCommitNotice
  } from '$lib/components/approvals/approvals-helpers';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import ProfileSwitcherSheet from '$lib/components/ProfileSwitcherSheet.svelte';
  import { lockBoardRequest, logoutRequest } from '$lib/profile-actions';
  import type { LayoutData } from './$types';

  let { data, children }: { data: LayoutData; children: Snippet } = $props();

  let switcherOpen = $state(false);
  let actionBusy = $state(false);
  let deferredNotices = $state<DeferredCommitNotice[]>([]);

  const navItems = [
    { href: '/manage/approve', label: 'Approve' },
    { href: '/manage/chores', label: 'Chores' },
    { href: '/manage/habits', label: 'Habits' },
    { href: '/family', label: 'Family' }
  ] as const;

  const pendingApprovalsCount = $derived(Math.max(0, data.pendingApprovalsCount ?? 0));
  const pendingBadgeText = $derived(
    pendingApprovalsCount > 99 ? '99+' : String(pendingApprovalsCount)
  );
  const pendingBadgeSrText = $derived(
    pendingApprovalsCount === 1
      ? '1 pending approval'
      : `${pendingApprovalsCount} pending approvals`
  );

  function syncDeferredNotices(): void {
    deferredNotices = readDeferredCommitNotices();
  }

  function handleDismissNotice(id: string): void {
    deferredNotices = dismissDeferredCommitNotice(id);
  }

  onMount(() => {
    syncDeferredNotices();
    window.addEventListener(DEFERRED_COMMIT_NOTICE_EVENT, syncDeferredNotices);
    return () => {
      window.removeEventListener(DEFERRED_COMMIT_NOTICE_EVENT, syncDeferredNotices);
    };
  });

  afterNavigate(() => {
    syncDeferredNotices();
  });

  function isActiveNav(href: string): boolean {
    const pathname = page.url.pathname;
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  async function handleBackToBoard(): Promise<void> {
    if (actionBusy) {
      return;
    }
    actionBusy = true;
    const result = await lockBoardRequest();
    actionBusy = false;
    if (result.ok) {
      await goto(resolve(result.redirectTo as Pathname), { invalidateAll: true });
    }
  }

  async function handleSignOut(): Promise<void> {
    if (actionBusy) {
      return;
    }
    actionBusy = true;
    const result = await logoutRequest();
    actionBusy = false;
    await goto(resolve(result.redirectTo as Pathname), { invalidateAll: true });
  }
</script>

<div data-typography="neutral" class="flex min-h-dvh flex-col bg-canvas font-sans text-ink">
  <header class="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur">
    <div class="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 px-4 py-3">
      <div class="min-w-0">
        <p class="truncate text-base font-bold tracking-tight text-ink">
          {data.family?.name ?? 'ChoreDojo'}
        </p>
        <p class="text-xs text-ink-muted">
          {#if data.session?.kind === 'board'}
            Family board · Parent unlocked
          {:else}
            Parent view
          {/if}
        </p>
      </div>

      <nav aria-label="Parent navigation" class="hidden items-center gap-1 sm:flex">
        {#each navItems as item (item.href)}
          {@const active = isActiveNav(item.href)}
          {@const showBadge = item.href === '/manage/approve' && pendingApprovalsCount > 0}
          <a
            href={resolve(item.href as Pathname)}
            aria-current={active ? 'page' : undefined}
            class={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              active
                ? 'bg-accent-soft text-accent-strong'
                : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
            }`}
          >
            <span>{item.label}</span>
            {#if showBadge}
              <span
                data-testid="approvals-nav-badge"
                class="inline-flex min-w-[20px] items-center justify-center rounded-full bg-accent px-1.5 py-0.5 text-xs leading-none font-bold text-on-accent tabular-nums"
              >
                <span aria-hidden="true">{pendingBadgeText}</span>
                <span class="sr-only"> ({pendingBadgeSrText})</span>
              </span>
            {/if}
          </a>
        {/each}
      </nav>

      <div class="flex items-center gap-2">
        {#if data.session?.kind === 'board'}
          <button
            type="button"
            disabled={actionBusy}
            onclick={handleBackToBoard}
            class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface-subtle px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Board
          </button>
        {/if}

        {#if data.activeProfile}
          <button
            type="button"
            onclick={() => {
              switcherOpen = true;
            }}
            aria-label={`Switch profile (active: ${data.activeProfile.name})`}
            class="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-border bg-surface px-2.5 py-1.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <MemberAvatar
              avatar={data.activeProfile.avatar}
              color={data.activeProfile.color}
              size="sm"
              solid
            />
            <span class="hidden max-w-[110px] truncate pr-1 sm:inline">
              {data.activeProfile.name}
            </span>
          </button>
        {:else if data.session?.kind === 'parent'}
          <button
            type="button"
            disabled={actionBusy}
            onclick={handleSignOut}
            class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Sign out
          </button>
        {/if}
      </div>
    </div>
  </header>

  <main class="mx-auto w-full max-w-4xl flex-1 px-4 pt-5 pb-24 sm:pb-8">
    {#if deferredNotices.length > 0}
      <div class="mb-4 space-y-2">
        {#each deferredNotices as notice (notice.id)}
          <div
            role="alert"
            data-testid="deferred-commit-error-banner"
            class="flex flex-col gap-2 rounded-2xl border border-status-danger/30 bg-status-danger-soft px-4 py-3 text-sm text-status-danger sm:flex-row sm:items-center sm:justify-between"
          >
            <div class="min-w-0 flex-1">
              <p class="font-bold">Could not save: {notice.actionLabel}</p>
              <p class="mt-0.5 text-xs font-medium">{notice.error}</p>
            </div>
            <div class="flex shrink-0 flex-wrap items-center gap-2">
              {#if page.url.pathname !== notice.retryHref}
                <a
                  href={resolve(notice.retryHref as Pathname)}
                  class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-status-danger/40 bg-surface px-3 py-2 text-xs font-bold text-status-danger transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Review &amp; retry
                </a>
              {/if}
              <button
                type="button"
                onclick={() => handleDismissNotice(notice.id)}
                class="inline-flex min-h-[44px] items-center justify-center rounded-xl px-3 py-2 text-xs font-bold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Dismiss
              </button>
            </div>
          </div>
        {/each}
      </div>
    {/if}

    {@render children()}
  </main>

  <nav
    aria-label="Parent mobile navigation"
    class="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 backdrop-blur sm:hidden"
  >
    <div class="mx-auto grid max-w-[480px] grid-cols-4 gap-1 px-2 py-1.5">
      {#each navItems as item (item.href)}
        {@const active = isActiveNav(item.href)}
        {@const showBadge = item.href === '/manage/approve' && pendingApprovalsCount > 0}
        <a
          href={resolve(item.href as Pathname)}
          aria-current={active ? 'page' : undefined}
          class={`inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            active ? 'bg-accent-soft text-accent-strong' : 'text-ink-secondary hover:text-ink'
          }`}
        >
          <span>{item.label}</span>
          {#if showBadge}
            <span
              data-testid="approvals-mobile-nav-badge"
              class="inline-flex min-w-[20px] items-center justify-center rounded-full bg-accent px-1.5 py-0.5 text-xs leading-none font-bold text-on-accent tabular-nums"
            >
              <span aria-hidden="true">{pendingBadgeText}</span>
              <span class="sr-only"> ({pendingBadgeSrText})</span>
            </span>
          {/if}
        </a>
      {/each}
    </div>
  </nav>
</div>

{#if data.session}
  <ProfileSwitcherSheet bind:open={switcherOpen} session={data.session} profiles={data.profiles} />
{/if}
