<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import { onDestroy } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import CashoutApprovalCard from '$lib/components/approvals/CashoutApprovalCard.svelte';
  import CompletionApprovalCard from '$lib/components/approvals/CompletionApprovalCard.svelte';
  import RequestApprovalCard from '$lib/components/approvals/RequestApprovalCard.svelte';
  import SendBackReasonSheet from '$lib/components/approvals/SendBackReasonSheet.svelte';
  import {
    commitWithDeferredNotice,
    recordDeferredCommitNotice,
    type ApprovalApiPayload,
    type ApprovalCompletionTarget
  } from '$lib/components/approvals/approvals-helpers';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { UndoToast, createUndoQueue, formatUsdCents } from '$lib/components/ui';
  import type {
    ApprovalCashoutItemView,
    ApprovalCompletionItemView,
    ApprovalRequestItemView
  } from '$lib/server/family-service';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  const undoQueue = createUndoQueue();
  const hiddenCompletionIds = new SvelteSet<string>();
  const hiddenRequestIds = new SvelteSet<string>();
  const hiddenCashoutIds = new SvelteSet<string>();

  let destroyed = false;
  let actionError = $state<string | null>(null);
  let sendBackSheetOpen = $state(false);
  let sendBackTarget = $state<ApprovalCompletionItemView | null>(null);

  onDestroy(() => {
    destroyed = true;
    undoQueue.destroy();
  });

  const baseApprovePath = resolve('/manage/approve' as Pathname);

  const visibleCompletions = $derived(
    data.completions.filter((item) => !hiddenCompletionIds.has(item.id))
  );
  const visibleCompletionTargets = $derived<ApprovalCompletionTarget[]>(
    visibleCompletions.map((item) => ({
      completionId: item.id,
      expectedSubmittedAt: item.submittedAt,
      expectedKidId: item.kidId
    }))
  );
  const visibleRequests = $derived(data.requests.filter((item) => !hiddenRequestIds.has(item.id)));
  const visibleCashouts = $derived(data.cashouts.filter((item) => !hiddenCashoutIds.has(item.id)));
  const visibleCompletionsTotalCents = $derived(
    visibleCompletions.reduce((sum, item) => sum + item.rewardCents, 0)
  );
  const isQueueEmpty = $derived(
    visibleCompletions.length === 0 && visibleRequests.length === 0 && visibleCashouts.length === 0
  );
  const activeKid = $derived(
    data.kidFilter ? (data.kids.find((kid) => kid.id === data.kidFilter) ?? null) : null
  );
  const displayedError = $derived(
    actionError ?? (form && 'error' in form && typeof form.error === 'string' ? form.error : null)
  );

  function kidFilterHref(kidId: string | null): string {
    if (kidId === null) {
      return baseApprovePath;
    }
    return `${baseApprovePath}?kid=${encodeURIComponent(kidId)}`;
  }

  function queueApprovalAction(options: {
    id: string;
    label: string;
    payload: ApprovalApiPayload;
    hideCompletionIds?: readonly string[];
    hideRequestIds?: readonly string[];
    hideCashoutIds?: readonly string[];
  }): void {
    actionError = null;
    const compIds = options.hideCompletionIds ?? [];
    const reqIds = options.hideRequestIds ?? [];
    const cashoutIds = options.hideCashoutIds ?? [];

    for (const id of compIds) {
      hiddenCompletionIds.add(id);
    }
    for (const id of reqIds) {
      hiddenRequestIds.add(id);
    }
    for (const id of cashoutIds) {
      hiddenCashoutIds.add(id);
    }

    const restore = () => {
      for (const id of compIds) {
        hiddenCompletionIds.delete(id);
      }
      for (const id of reqIds) {
        hiddenRequestIds.delete(id);
      }
      for (const id of cashoutIds) {
        hiddenCashoutIds.delete(id);
      }
    };

    undoQueue.enqueue({
      id: options.id,
      label: options.label,
      onUndo: restore,
      commit: async (ctx) => {
        const result = await commitWithDeferredNotice({
          payload: options.payload,
          actionLabel: options.label,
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
            restore();
            actionError = result.error;
            return;
          }
          restore();
          actionError = result.error;
          return;
        }
        if (!destroyed) {
          await invalidateAll();
          restore();
        }
      },
      onError: () => {
        const fallbackError = 'Unable to save approval action. Please try again.';
        if (destroyed) {
          recordDeferredCommitNotice({
            actionLabel: options.label,
            error: fallbackError,
            retryHref: '/manage/approve'
          });
          return;
        }
        restore();
        actionError = fallbackError;
      }
    });
  }

  function handleApproveCompletion(item: ApprovalCompletionItemView): void {
    queueApprovalAction({
      id: `completion:${item.id}`,
      label: `Approved ${item.choreName} (${formatUsdCents(item.rewardCents)})`,
      payload: {
        action: 'approveCompletion',
        completionId: item.id,
        expectedSubmittedAt: item.submittedAt,
        expectedKidId: item.kidId
      },
      hideCompletionIds: [item.id]
    });
  }

  function handleOpenSendBack(item: ApprovalCompletionItemView): void {
    sendBackTarget = item;
    sendBackSheetOpen = true;
  }

  function handleConfirmSendBack(item: ApprovalCompletionItemView, reason?: string): void {
    queueApprovalAction({
      id: `completion:${item.id}`,
      label: `Sent back ${item.choreName}`,
      payload:
        reason !== undefined
          ? {
              action: 'sendBackCompletion',
              completionId: item.id,
              reason,
              expectedSubmittedAt: item.submittedAt,
              expectedKidId: item.kidId
            }
          : {
              action: 'sendBackCompletion',
              completionId: item.id,
              expectedSubmittedAt: item.submittedAt,
              expectedKidId: item.kidId
            },
      hideCompletionIds: [item.id]
    });
  }

  function handleApproveAllSubmit(event: SubmitEvent): void {
    event.preventDefault();
    if (visibleCompletions.length === 0) {
      return;
    }

    const targets: ApprovalCompletionTarget[] = visibleCompletions.map((item) => ({
      completionId: item.id,
      expectedSubmittedAt: item.submittedAt,
      expectedKidId: item.kidId
    }));
    const targetIds = targets.map((item) => item.completionId);
    const count = targets.length;
    const totalLabel = formatUsdCents(visibleCompletionsTotalCents);
    const kidFilter = data.kidFilter ?? undefined;

    queueApprovalAction({
      id: `approve-all:${kidFilter ?? 'all'}:${targets.map((item) => `${item.completionId}@${item.expectedSubmittedAt}`).join(',')}`,
      label: `Approved ${count} ${count === 1 ? 'chore' : 'chores'} (${totalLabel})`,
      payload:
        kidFilter !== undefined
          ? { action: 'approveAllCompletions', kidFilter, targets }
          : { action: 'approveAllCompletions', targets },
      hideCompletionIds: targetIds
    });
  }

  function handleApproveDidRequest(item: ApprovalRequestItemView, amountCents: number): void {
    queueApprovalAction({
      id: `request:${item.id}`,
      label: `Paid ${item.name} (${formatUsdCents(amountCents)})`,
      payload: {
        action: 'approveDidRequest',
        requestId: item.id,
        amountCents
      },
      hideRequestIds: [item.id]
    });
  }

  function handleRejectRequest(item: ApprovalRequestItemView): void {
    queueApprovalAction({
      id: `request:${item.id}`,
      label: `Rejected ${item.name}`,
      payload: {
        action: 'rejectRequest',
        requestId: item.id
      },
      hideRequestIds: [item.id]
    });
  }

  function handleApproveCashout(item: ApprovalCashoutItemView): void {
    queueApprovalAction({
      id: `cashout:${item.id}`,
      label: `Approved ${item.kidName}'s ${formatUsdCents(item.amountCents)} cash-out (${formatUsdCents(item.kidCashCents)} cash · ${formatUsdCents(item.vaultShareCents)} Vault)`,
      payload: {
        action: 'approveCashout',
        cashoutId: item.id
      },
      hideCashoutIds: [item.id]
    });
  }

  function handleDenyCashout(item: ApprovalCashoutItemView): void {
    queueApprovalAction({
      id: `cashout:${item.id}`,
      label: `Denied ${item.kidName}'s ${formatUsdCents(item.amountCents)} cash-out`,
      payload: {
        action: 'denyCashout',
        cashoutId: item.id
      },
      hideCashoutIds: [item.id]
    });
  }
</script>

<svelte:head>
  <title>Approvals · ChoreDojo</title>
</svelte:head>

<section class="space-y-5">
  <header class="flex flex-wrap items-start justify-between gap-3">
    <div class="min-w-0">
      <h1 class="text-2xl font-bold tracking-tight text-ink">Approvals</h1>
      <p class="mt-1 text-sm text-ink-secondary">
        Review completed chores, cash-outs, and kid requests. Swipe right to approve or left to send
        back or deny.
      </p>
    </div>

    {#if visibleCompletions.length > 0}
      <form method="POST" action="?/approveAllCompletions" onsubmit={handleApproveAllSubmit}>
        <input type="hidden" name="kidFilter" value={data.kidFilter ?? 'all'} />
        <input type="hidden" name="targetsJson" value={JSON.stringify(visibleCompletionTargets)} />
        <button
          type="submit"
          class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-bold text-on-accent shadow-sm transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Approve all ({visibleCompletions.length} · {formatUsdCents(visibleCompletionsTotalCents)})
        </button>
      </form>
    {/if}
  </header>

  {#if data.kids.length > 0}
    <nav aria-label="Filter approvals by kid" class="flex flex-wrap items-center gap-2">
      <!-- eslint-disable svelte/no-navigation-without-resolve -- base path resolved via resolve() in baseApprovePath -->
      <a
        href={kidFilterHref(null)}
        aria-current={data.kidFilter === null ? 'page' : undefined}
        class={`inline-flex min-h-[44px] items-center justify-center rounded-full px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          data.kidFilter === null
            ? 'bg-accent text-on-accent'
            : 'border border-border bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink'
        }`}
      >
        All
      </a>

      {#each data.kids as kid (kid.id)}
        {@const selected = data.kidFilter === kid.id}
        <a
          href={kidFilterHref(kid.id)}
          data-accent={kid.color}
          aria-current={selected ? 'page' : undefined}
          class={`inline-flex min-h-[44px] items-center gap-2 rounded-full pr-4 pl-1.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            selected
              ? 'bg-accent text-on-accent'
              : 'border border-border bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink'
          }`}
        >
          <MemberAvatar avatar={kid.avatar} color={kid.color} size="sm" solid={selected} />
          <span class="max-w-[140px] truncate">{kid.name}</span>
        </a>
      {/each}
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
    </nav>
  {/if}

  {#if displayedError}
    <div
      role="alert"
      class="flex items-start justify-between gap-3 rounded-2xl border border-status-danger/30 bg-status-danger-soft px-4 py-3 text-sm font-medium text-status-danger"
    >
      <p class="min-w-0 flex-1">{displayedError}</p>
      <button
        type="button"
        onclick={() => {
          actionError = null;
        }}
        class="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg px-2 text-xs font-bold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Dismiss
      </button>
    </div>
  {/if}

  {#if isQueueEmpty}
    <div class="rounded-2xl border border-border bg-surface p-8 text-center shadow-sm">
      <p class="text-lg font-bold text-ink">All caught up</p>
      {#if activeKid && data.totalPendingCount > 0}
        <p class="mt-2 text-sm text-ink-secondary">
          Nothing is waiting for {activeKid.name} right now.
        </p>
        <!-- eslint-disable svelte/no-navigation-without-resolve -- base path resolved via resolve() in baseApprovePath -->
        <a
          href={kidFilterHref(null)}
          class="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Show all kids
        </a>
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      {:else}
        <p class="mt-2 text-sm text-ink-secondary">Nothing is waiting for approval right now.</p>
      {/if}
    </div>
  {:else}
    {#if visibleCompletions.length > 0}
      <section aria-labelledby="completions-heading" class="space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h2
            id="completions-heading"
            class="text-sm font-bold tracking-wide text-ink-secondary uppercase"
          >
            Completions ({visibleCompletions.length})
          </h2>
          <p class="text-xs font-semibold text-ink-muted tabular-nums">
            {formatUsdCents(visibleCompletionsTotalCents)} total
          </p>
        </div>

        <div class="space-y-3">
          {#each visibleCompletions as item (item.id)}
            <CompletionApprovalCard
              {item}
              today={data.today}
              onApprove={handleApproveCompletion}
              onSendBack={handleOpenSendBack}
            />
          {/each}
        </div>
      </section>
    {/if}

    {#if visibleCashouts.length > 0}
      <section
        aria-labelledby="cashouts-heading"
        data-testid="approvals-cashouts-section"
        class="space-y-3"
      >
        <h2
          id="cashouts-heading"
          class="text-sm font-bold tracking-wide text-ink-secondary uppercase"
        >
          Cash-outs ({visibleCashouts.length})
        </h2>

        <div class="space-y-3">
          {#each visibleCashouts as item (item.id)}
            <CashoutApprovalCard
              {item}
              onApprove={handleApproveCashout}
              onDeny={handleDenyCashout}
            />
          {/each}
        </div>
      </section>
    {/if}

    {#if visibleRequests.length > 0}
      <section aria-labelledby="requests-heading" class="space-y-3">
        <h2
          id="requests-heading"
          class="text-sm font-bold tracking-wide text-ink-secondary uppercase"
        >
          Requests ({visibleRequests.length})
        </h2>

        <div class="space-y-3">
          {#each visibleRequests as item (item.id)}
            <RequestApprovalCard
              {item}
              onApproveDid={handleApproveDidRequest}
              onReject={handleRejectRequest}
            />
          {/each}
        </div>
      </section>
    {/if}
  {/if}
</section>

<SendBackReasonSheet
  bind:open={sendBackSheetOpen}
  item={sendBackTarget}
  onConfirm={handleConfirmSendBack}
/>

<UndoToast queue={undoQueue} />
