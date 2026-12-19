<script lang="ts">
  import ChoreIcon from '$lib/components/ui/ChoreIcon.svelte';
  import SwipeRow from '$lib/components/ui/SwipeRow.svelte';
  import { formatUsdCents } from '$lib/components/ui/count-up';
  import { CURATED_ICONS } from '$lib/icons';
  import { triggerCheckHaptic } from '$lib/motion';
  import type { KidHomeChoreItemView, KidHomeChoreStatus } from '$lib/server/family-service';

  interface Props {
    chores: readonly KidHomeChoreItemView[];
    doneCount: number;
    dueCount: number;
    busyChoreIds: ReadonlySet<string>;
    recentCheckedChoreId: string | null;
    onCheck: (choreId: string) => void;
    onUndo: (completionId: string, choreId: string) => void;
    onOpenRequest: () => void;
  }

  let {
    chores,
    doneCount,
    dueCount,
    busyChoreIds,
    recentCheckedChoreId,
    onCheck,
    onUndo,
    onOpenRequest
  }: Props = $props();

  const allDueDone = $derived(dueCount > 0 && doneCount >= dueCount);

  function assertNever(value: never): never {
    throw new Error(`Unexpected chore status: ${String(value)}`);
  }

  function handleCheckWithHaptic(choreId: string): void {
    triggerCheckHaptic();
    onCheck(choreId);
  }

  function cardBorderClass(status: KidHomeChoreStatus): string {
    switch (status) {
      case 'due':
        return 'border-border';
      case 'sent_back':
        return 'border-status-warning/50';
      case 'pending':
        return 'border-accent/35';
      case 'approved':
        return 'border-status-success/40';
      case 'taken_by_sibling':
        return 'border-border opacity-75';
      default:
        return assertNever(status);
    }
  }

  function iconWrapperClass(status: KidHomeChoreStatus): string {
    switch (status) {
      case 'due':
        return 'bg-accent-soft text-accent-strong';
      case 'sent_back':
        return 'bg-status-warning-soft text-status-warning';
      case 'pending':
        return 'bg-status-warning-soft text-status-warning';
      case 'approved':
        return 'bg-status-success-soft text-status-success';
      case 'taken_by_sibling':
        return 'bg-surface-subtle text-ink-muted';
      default:
        return assertNever(status);
    }
  }
</script>

<section aria-labelledby="kid-chores-heading" data-testid="kid-chores-section" class="space-y-3">
  <div class="flex items-center justify-between gap-2">
    <div class="flex min-w-0 items-center gap-2">
      <h2 id="kid-chores-heading" class="truncate text-lg font-bold tracking-tight text-ink">
        Today's chores
      </h2>
      {#if dueCount > 0}
        <span
          class="shrink-0 rounded-full bg-surface-subtle px-2.5 py-0.5 font-display text-xs font-bold text-ink-secondary tabular-nums"
        >
          {doneCount}/{dueCount}
        </span>
      {/if}
    </div>

    <button
      type="button"
      onclick={onOpenRequest}
      class="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <span aria-hidden="true">+</span>
      <span>Request</span>
    </button>
  </div>

  {#if chores.length === 0}
    <div
      data-testid="chores-empty-state"
      class="rounded-2xl border border-border bg-surface p-6 text-center shadow-sm"
    >
      <p class="text-base font-bold text-ink">All done for today</p>
      <p class="mt-1 text-sm text-ink-secondary">
        Want to earn extra? Tap Request to ask a parent for a chore.
      </p>
    </div>
  {:else}
    {#if allDueDone}
      <div
        class="rounded-xl border border-status-success/30 bg-status-success-soft px-3.5 py-2.5 text-sm font-semibold text-status-success"
      >
        All done for today!
      </div>
    {/if}

    <ul class="space-y-2.5">
      {#each chores as chore (chore.choreId)}
        {@const busy = busyChoreIds.has(chore.choreId)}
        {@const justChecked = recentCheckedChoreId === chore.choreId}
        <li data-testid="kid-chore-card" data-chore-id={chore.choreId} data-status={chore.status}>
          <SwipeRow
            disabled={!chore.canSubmit || busy}
            vibrateOnTrigger={false}
            onSwipeRight={chore.canSubmit ? () => handleCheckWithHaptic(chore.choreId) : undefined}
            rightLabel={chore.status === 'sent_back' ? 'Redo' : 'Done'}
            rightTone="accent"
            class={`rounded-2xl border shadow-sm transition-transform duration-200 motion-reduce:transition-none ${cardBorderClass(chore.status)} ${
              justChecked ? 'animate-spring-pop' : ''
            }`}
          >
            <div class="flex items-center justify-between gap-3 p-3.5">
              <div class="flex min-w-0 flex-1 items-start gap-3">
                <span
                  class={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${iconWrapperClass(chore.status)} ${
                    justChecked ? 'animate-check-pop' : ''
                  }`}
                >
                  <ChoreIcon icon={chore.icon} options={CURATED_ICONS} size="md" />
                </span>

                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p
                      class={`truncate text-base font-bold ${
                        chore.status === 'taken_by_sibling' ? 'text-ink-secondary' : 'text-ink'
                      }`}
                    >
                      {chore.name}
                    </p>
                    {#if chore.status !== 'approved'}
                      <span
                        class="inline-flex shrink-0 rounded-full bg-accent-soft px-2 py-0.5 font-display text-xs font-bold text-accent-strong tabular-nums"
                      >
                        {formatUsdCents(chore.rewardCents)}
                      </span>
                    {/if}
                  </div>

                  {#if chore.status === 'pending'}
                    <p
                      class="mt-1 inline-flex rounded-full bg-status-warning-soft px-2.5 py-0.5 text-xs font-semibold text-status-warning"
                    >
                      Waiting for approval
                    </p>
                  {:else if chore.status === 'approved'}
                    <p
                      class="mt-1 inline-flex rounded-full bg-status-success-soft px-2.5 py-0.5 text-xs font-bold text-status-success tabular-nums"
                    >
                      Earned {formatUsdCents(chore.rewardCents)}
                    </p>
                  {:else if chore.status === 'sent_back'}
                    <p
                      class="mt-1 rounded-lg bg-status-warning-soft px-2.5 py-1 text-xs font-semibold break-words text-status-warning"
                    >
                      {chore.reason ? `Sent back: ${chore.reason}` : 'Sent back — try again'}
                    </p>
                  {:else if chore.status === 'taken_by_sibling'}
                    <p
                      class="mt-1 inline-flex rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-ink-secondary"
                    >
                      {chore.takenByName ?? 'Sibling'}'s on it
                    </p>
                  {:else if chore.mode === 'race'}
                    <p class="mt-0.5 text-xs text-ink-muted">
                      First to finish · Swipe right or tap
                    </p>
                  {:else}
                    <p class="mt-0.5 text-xs text-ink-muted">Swipe right or tap to check off</p>
                  {/if}
                </div>
              </div>

              {#if chore.status === 'due' || chore.status === 'sent_back'}
                <button
                  type="button"
                  disabled={busy}
                  onclick={() => handleCheckWithHaptic(chore.choreId)}
                  aria-label={chore.status === 'sent_back'
                    ? `Check ${chore.name} again`
                    : `Check ${chore.name}`}
                  class="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-accent px-3.5 py-2 text-sm font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                >
                  {busy ? '…' : chore.status === 'sent_back' ? 'Redo' : 'Check'}
                </button>
              {:else if chore.status === 'pending' && chore.canUndo}
                <button
                  type="button"
                  disabled={busy}
                  onclick={() => onUndo(chore.completionId, chore.choreId)}
                  aria-label={`Undo ${chore.name}`}
                  class="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-border-strong bg-surface-subtle px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                >
                  {busy ? '…' : 'Undo'}
                </button>
              {:else if chore.status === 'approved'}
                <span
                  aria-hidden="true"
                  class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-status-success-soft text-status-success"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    class="h-5 w-5"
                  >
                    <path d="M5 12l5 5L20 7" />
                  </svg>
                </span>
              {/if}
            </div>
          </SwipeRow>
        </li>
      {/each}
    </ul>
  {/if}
</section>
