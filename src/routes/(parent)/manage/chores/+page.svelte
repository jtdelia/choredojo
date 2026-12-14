<script lang="ts">
  import { enhance } from '$app/forms';
  import { goto, invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import type { Pathname } from '$app/types';
  import { onDestroy } from 'svelte';
  import {
    commitWithDeferredNotice,
    recordDeferredCommitNotice
  } from '$lib/components/approvals/approvals-helpers';
  import ChoreEditorSheet, {
    type ChoreEditorMode,
    type ChoreEditorSavedAction
  } from '$lib/components/chores/ChoreEditorSheet.svelte';
  import {
    formatChoreScheduleSummary,
    formatPendingAssignmentNote,
    type ParentChoreItemClientView,
    type ParsedChoreCreateInput
  } from '$lib/components/chores/chore-form-helpers';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { ChoreIcon, UndoToast, createUndoQueue, formatUsdCents } from '$lib/components/ui';
  import { CURATED_ICONS } from '$lib/icons';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  const undoQueue = createUndoQueue();
  let destroyed = false;

  onDestroy(() => {
    destroyed = true;
    undoQueue.destroy();
  });

  let editorOpen = $state(false);
  let editorMode = $state<ChoreEditorMode>('create');
  let editingChore = $state<ParentChoreItemClientView | null>(null);
  let handledPrefillRequestId = $state<string | null>(null);
  let handledPrefillHabitId = $state<string | null>(null);

  let togglingChoreId = $state<string | null>(null);
  let bannerMessage = $state<string | null>(null);
  let bannerTone = $state<'success' | 'danger'>('success');

  const activeFilterKid = $derived(
    data.kidFilter ? (data.kids.find((kid) => kid.id === data.kidFilter) ?? null) : null
  );

  $effect(() => {
    const prefill = data.prefillRequest;
    if (prefill && prefill.id !== handledPrefillRequestId) {
      handledPrefillRequestId = prefill.id;
      editorMode = 'fromRequest';
      editingChore = null;
      editorOpen = true;
    }
  });

  $effect(() => {
    const prefill = data.prefillHabit;
    if (prefill && prefill.id !== handledPrefillHabitId && !data.prefillRequest) {
      handledPrefillHabitId = prefill.id;
      editorMode = 'fromHabit';
      editingChore = null;
      editorOpen = true;
    }
  });

  $effect(() => {
    if (!form) {
      return;
    }
    if (
      'success' in form &&
      form.success &&
      'message' in form &&
      typeof form.message === 'string'
    ) {
      bannerTone = 'success';
      bannerMessage = form.message;
    } else if ('error' in form && typeof form.error === 'string') {
      bannerTone = 'danger';
      bannerMessage = form.error;
    }
  });

  function openCreateChore(): void {
    editorMode = 'create';
    editingChore = null;
    editorOpen = true;
  }

  function openEditChore(chore: ParentChoreItemClientView): void {
    editorMode = 'edit';
    editingChore = chore;
    editorOpen = true;
  }

  async function clearPrefillParams(): Promise<void> {
    if (!page.url.searchParams.has('fromRequest') && !page.url.searchParams.has('fromHabit')) {
      return;
    }
    const target = data.kidFilter
      ? `/manage/chores?kid=${encodeURIComponent(data.kidFilter)}`
      : '/manage/chores';
    await goto(resolve(target as Pathname), { replaceState: true, noScroll: true });
  }

  function handleEditorSaved(message: string, action: ChoreEditorSavedAction): void {
    bannerTone = 'success';
    bannerMessage = message;
    if (action === 'convertRequestToChore' || editorMode === 'fromHabit') {
      void clearPrefillParams();
    }
  }

  function handleQueueFromRequest(payload: {
    requestId: string;
    chore: ParsedChoreCreateInput;
  }): void {
    bannerMessage = null;
    void clearPrefillParams();
    const label = `Added "${payload.chore.name}" as chore`;

    undoQueue.enqueue({
      id: `convert-request:${payload.requestId}`,
      label,
      onUndo: () => {
        if (!destroyed) {
          bannerTone = 'success';
          bannerMessage = `Cancelled adding "${payload.chore.name}". The request is still pending.`;
        }
      },
      commit: async (ctx) => {
        const result = await commitWithDeferredNotice({
          payload: {
            action: 'convertWantRequestToChore',
            requestId: payload.requestId,
            chore: payload.chore
          },
          actionLabel: label,
          retryHref: '/manage/approve',
          reason: ctx.reason,
          keepalive: ctx.keepalive,
          isDestroyed: () => destroyed
        });
        if (!result.ok) {
          if (destroyed) {
            return;
          }
          if (result.status === 404 || result.status === 409) {
            await invalidateAll();
          }
          bannerTone = 'danger';
          bannerMessage = result.error;
          return;
        }
        if (!destroyed) {
          bannerTone = 'success';
          bannerMessage = `Added "${payload.chore.name}" from request.`;
          await invalidateAll();
        }
      },
      onError: () => {
        const fallbackError = 'Unable to save chore from request. Please try again.';
        if (destroyed) {
          recordDeferredCommitNotice({
            actionLabel: label,
            error: fallbackError,
            retryHref: '/manage/approve'
          });
          return;
        }
        bannerTone = 'danger';
        bannerMessage = fallbackError;
      }
    });
  }

  function handleEditorClose(): void {
    if (editorMode === 'fromRequest' || editorMode === 'fromHabit') {
      void clearPrefillParams();
    }
  }
</script>

<svelte:head>
  <title>Chores · ChoreDojo</title>
</svelte:head>

{#snippet choreCard(chore: ParentChoreItemClientView)}
  <li
    class={`rounded-2xl border border-border bg-surface p-4 shadow-sm transition-opacity ${
      chore.enabled ? '' : 'opacity-75'
    }`}
  >
    <div class="flex items-start gap-3">
      <span
        class={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
          chore.enabled ? 'bg-accent-soft text-accent-strong' : 'bg-surface-subtle text-ink-muted'
        }`}
      >
        <ChoreIcon icon={chore.icon} options={CURATED_ICONS} size="md" />
      </span>

      <div class="min-w-0 flex-1 space-y-1">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 class="min-w-0 text-base font-bold break-words text-ink">{chore.name}</h3>
          <span class="shrink-0 text-base font-bold text-accent-strong tabular-nums">
            {formatUsdCents(chore.rewardCents)}
          </span>
        </div>

        <p class="text-sm text-ink-secondary">{formatChoreScheduleSummary(chore)}</p>

        <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
          {#if chore.mode === 'race'}
            <span
              class="inline-flex items-center rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent-strong"
            >
              First to finish
            </span>
          {/if}

          {#if !chore.enabled}
            <span
              class="inline-flex items-center rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-ink-secondary"
            >
              Paused
            </span>
          {/if}
        </div>

        {#if chore.pendingAssignment}
          <p
            class="mt-1.5 rounded-lg border border-status-warning/25 bg-status-warning-soft px-2.5 py-1.5 text-xs font-medium text-status-warning"
          >
            {formatPendingAssignmentNote(chore.pendingAssignment)}
          </p>
        {/if}
      </div>
    </div>

    <div
      class="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"
    >
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <div class="flex -space-x-1.5" aria-hidden="true">
          {#each chore.kids as kid (kid.id)}
            <span class="rounded-full ring-2 ring-surface">
              <MemberAvatar avatar={kid.avatar} color={kid.color} size="sm" />
            </span>
          {/each}
        </div>
        <span class="truncate text-xs font-medium text-ink-secondary">
          {chore.kids.map((kid) => kid.name).join(', ')}
        </span>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <form
          method="POST"
          action="?/toggleEnabled"
          use:enhance={() => {
            togglingChoreId = chore.id;
            return async ({ update }) => {
              togglingChoreId = null;
              await update();
            };
          }}
        >
          <input type="hidden" name="choreId" value={chore.id} />
          <input type="hidden" name="enabled" value={chore.enabled ? 'false' : 'true'} />
          <button
            type="submit"
            role="switch"
            aria-checked={chore.enabled}
            aria-label={`Enable ${chore.name}`}
            disabled={togglingChoreId === chore.id}
            class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl px-1.5 transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
          >
            <span
              aria-hidden="true"
              class={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
                chore.enabled ? 'border-accent bg-accent' : 'border-border-strong bg-surface-subtle'
              }`}
            >
              <span
                class={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none ${
                  chore.enabled ? 'translate-x-5' : 'translate-x-1'
                }`}
              ></span>
            </span>
          </button>
        </form>

        <button
          type="button"
          onclick={() => openEditChore(chore)}
          aria-label={`Edit ${chore.name}`}
          class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Edit
        </button>
      </div>
    </div>
  </li>
{/snippet}

<div class="space-y-6">
  <header class="flex flex-wrap items-start justify-between gap-3">
    <div class="min-w-0 space-y-1">
      <h1 class="text-2xl font-bold tracking-tight text-ink">Chores</h1>
      <p class="text-sm text-ink-secondary">
        Create and schedule daily, weekly, and one-time chores for your kids.
      </p>
    </div>

    <button
      type="button"
      onclick={openCreateChore}
      disabled={data.kids.length === 0}
      class="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
    >
      + Add chore
    </button>
  </header>

  {#if bannerMessage}
    <div
      role={bannerTone === 'danger' ? 'alert' : 'status'}
      class={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
        bannerTone === 'danger'
          ? 'border-status-danger/30 bg-status-danger-soft text-status-danger'
          : 'border-status-success/30 bg-status-success-soft text-status-success'
      }`}
    >
      <span>{bannerMessage}</span>
      <button
        type="button"
        onclick={() => {
          bannerMessage = null;
        }}
        aria-label="Dismiss notice"
        class="-my-1 -mr-1 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-xs font-bold hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        ✕
      </button>
    </div>
  {/if}

  {#if data.kids.length > 0}
    <nav aria-label="Filter chores by kid" class="flex flex-wrap items-center gap-2">
      <a
        href={resolve('/manage/chores?kid=all' as Pathname)}
        aria-current={data.kidFilter === null ? 'page' : undefined}
        class={`inline-flex min-h-[44px] items-center justify-center rounded-full border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          data.kidFilter === null
            ? 'border-accent bg-accent text-on-accent'
            : 'border-border bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink'
        }`}
      >
        All
      </a>

      {#each data.kids as kid (kid.id)}
        {@const active = data.kidFilter === kid.id}
        <a
          href={resolve(`/manage/chores?kid=${encodeURIComponent(kid.id)}` as Pathname)}
          aria-current={active ? 'page' : undefined}
          class={`inline-flex min-h-[44px] items-center gap-2 rounded-full border py-1.5 pr-4 pl-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            active
              ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
              : 'border-border bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink'
          }`}
        >
          <MemberAvatar avatar={kid.avatar} color={kid.color} size="sm" />
          <span class="max-w-[140px] truncate">{kid.name}</span>
        </a>
      {/each}
    </nav>
  {/if}

  {#if data.kids.length === 0}
    <div class="rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
      <p class="text-base font-semibold text-ink">Add a kid first</p>
      <p class="mt-1.5 text-sm text-ink-secondary">
        Add at least one kid on the
        <a
          href={resolve('/family' as Pathname)}
          class="font-semibold text-accent underline underline-offset-2"
        >
          Family
        </a>
        tab before setting up chores.
      </p>
    </div>
  {:else if data.totalCount === 0}
    <div class="rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
      <p class="text-base font-semibold text-ink">
        {#if activeFilterKid}
          No chores assigned to {activeFilterKid.name}
        {:else}
          No chores yet
        {/if}
      </p>
      <p class="mt-1.5 text-sm text-ink-secondary">
        {#if activeFilterKid}
          Add a chore for {activeFilterKid.name} or switch back to All kids.
        {:else}
          Create your first daily, weekly, or one-time chore to get started.
        {/if}
      </p>
      <div class="mt-4 flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onclick={openCreateChore}
          class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Add chore
        </button>
      </div>
    </div>
  {:else}
    <section aria-labelledby="daily-chores-heading" class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h2 id="daily-chores-heading" class="text-lg font-bold text-ink">Daily</h2>
        <span
          class="rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-ink-secondary tabular-nums"
        >
          {data.daily.length}
        </span>
      </div>

      {#if data.daily.length === 0}
        <p class="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-ink-muted">
          No daily chores in this view.
        </p>
      {:else}
        <ul class="space-y-3" aria-label="Daily chores">
          {#each data.daily as chore (chore.id)}
            {@render choreCard(chore)}
          {/each}
        </ul>
      {/if}
    </section>

    <section aria-labelledby="weekly-chores-heading" class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h2 id="weekly-chores-heading" class="text-lg font-bold text-ink">Weekly</h2>
        <span
          class="rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-ink-secondary tabular-nums"
        >
          {data.weekly.length}
        </span>
      </div>

      {#if data.weekly.length === 0}
        <p class="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-ink-muted">
          No weekly or one-time chores in this view.
        </p>
      {:else}
        <ul class="space-y-3" aria-label="Weekly chores">
          {#each data.weekly as chore (chore.id)}
            {@render choreCard(chore)}
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</div>

<ChoreEditorSheet
  bind:open={editorOpen}
  mode={editorMode}
  kids={data.kids}
  today={data.today}
  chore={editingChore}
  prefillRequest={data.prefillRequest}
  prefillHabit={data.prefillHabit}
  defaultKidId={data.kidFilter}
  onSaved={handleEditorSaved}
  onQueueFromRequest={handleQueueFromRequest}
  onClose={handleEditorClose}
/>

<UndoToast queue={undoQueue} />
