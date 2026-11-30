<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import { CURATED_ICONS } from '$lib/icons';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { ChoreIcon, SwipeRow, formatUsdCents } from '$lib/components/ui';
  import type { ApprovalRequestItemView } from '$lib/server/family-service';
  import { formatCentsForInput, parseDollarInputToCents } from './approvals-helpers';

  interface Props {
    item: ApprovalRequestItemView;
    onApproveDid: (item: ApprovalRequestItemView, amountCents: number) => void;
    onReject: (item: ApprovalRequestItemView) => void;
  }

  let { item, onApproveDid, onReject }: Props = $props();

  let draftAmount = $state<string | null>(null);
  let amountError = $state<string | null>(null);

  const amountValue = $derived(draftAmount ?? formatCentsForInput(item.amountCents));
  const amountInputId = $derived(`request-amount-${item.id}`);
  const amountErrorId = $derived(`request-amount-error-${item.id}`);
  const addAsChoreHref = $derived(
    `${resolve('/manage/chores' as Pathname)}?fromRequest=${encodeURIComponent(item.id)}`
  );
  const suggestedLabel = $derived(formatUsdCents(item.amountCents));

  const kindBadgeLabel = $derived.by(() => {
    switch (item.kind) {
      case 'did':
        return 'Already did it';
      case 'want':
        return 'Want to do it';
      default: {
        const exhaustiveCheck: never = item.kind;
        return exhaustiveCheck;
      }
    }
  });

  function tryApproveDid(): void {
    const parsed = parseDollarInputToCents(amountValue);
    if (!parsed.ok) {
      amountError = parsed.error;
      return;
    }
    amountError = null;
    onApproveDid(item, parsed.cents);
  }

  function handleApproveDidSubmit(event: SubmitEvent): void {
    event.preventDefault();
    tryApproveDid();
  }

  function handleRejectSubmit(event: SubmitEvent): void {
    event.preventDefault();
    onReject(item);
  }

  function handleSwipeRight(): void {
    switch (item.kind) {
      case 'did':
        tryApproveDid();
        return;
      case 'want':
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- base path resolved via resolve() in addAsChoreHref
        void goto(addAsChoreHref);
        return;
      default: {
        const exhaustiveCheck: never = item.kind;
        return exhaustiveCheck;
      }
    }
  }
</script>

<article data-testid={`approval-request-${item.id}`} class="min-w-0">
  <SwipeRow
    onSwipeRight={handleSwipeRight}
    onSwipeLeft={() => onReject(item)}
    rightLabel={item.kind === 'did' ? 'Approve & pay' : 'Add as chore'}
    leftLabel="Reject"
    rightTone={item.kind === 'did' ? 'success' : 'accent'}
    leftTone="danger"
    class="border border-border bg-surface shadow-sm"
  >
    <div class="p-4">
      <div class="flex items-start justify-between gap-3">
        <div class="flex min-w-0 items-start gap-3">
          <MemberAvatar avatar={item.kidAvatar} color={item.kidColor} size="sm" />

          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <ChoreIcon
                icon={item.icon}
                options={CURATED_ICONS}
                size="sm"
                class="text-ink-secondary"
              />
              <h3 class="truncate text-base font-bold text-ink">{item.name}</h3>
            </div>
            <div
              class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary"
            >
              <span class="font-medium text-ink">{item.kidName}</span>
              <span aria-hidden="true">·</span>
              <span
                class="rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-ink-secondary"
              >
                {kindBadgeLabel}
              </span>
            </div>
          </div>
        </div>

        <p class="shrink-0 text-sm font-semibold text-ink-secondary tabular-nums">
          {item.kind === 'did' ? `Asked ${suggestedLabel}` : suggestedLabel}
        </p>
      </div>

      {#if item.kind === 'did'}
        <div class="mt-3.5 space-y-2" data-no-swipe>
          <form
            method="POST"
            action="?/approveDidRequest"
            onsubmit={handleApproveDidSubmit}
            class="flex flex-wrap items-end gap-2"
          >
            <input type="hidden" name="requestId" value={item.id} />

            <div class="min-w-[116px] flex-1 sm:max-w-[140px] sm:flex-none">
              <label for={amountInputId} class="block text-xs font-semibold text-ink-secondary">
                Pay amount
              </label>
              <div class="relative mt-1">
                <span
                  aria-hidden="true"
                  class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm font-semibold text-ink-muted"
                >
                  $
                </span>
                <input
                  id={amountInputId}
                  name="amount"
                  type="text"
                  inputmode="decimal"
                  autocomplete="off"
                  value={amountValue}
                  aria-invalid={amountError ? 'true' : undefined}
                  aria-describedby={amountError ? amountErrorId : undefined}
                  oninput={(event) => {
                    draftAmount = event.currentTarget.value;
                    if (amountError) {
                      amountError = null;
                    }
                  }}
                  class="min-h-[44px] w-full rounded-xl border border-border-strong bg-surface py-2 pr-3 pl-7 text-sm font-semibold text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                />
              </div>
            </div>

            <button
              type="submit"
              class="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:flex-none"
            >
              Approve &amp; pay
              <span class="sr-only"> {item.name} ({item.kidName})</span>
            </button>

            <button
              type="submit"
              formaction="?/rejectRequest"
              onclick={(event) => {
                event.preventDefault();
                onReject(item);
              }}
              class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Reject
              <span class="sr-only"> {item.name} ({item.kidName})</span>
            </button>
          </form>

          {#if amountError}
            <p id={amountErrorId} role="alert" class="text-xs font-medium text-status-danger">
              {amountError}
            </p>
          {/if}
        </div>
      {:else}
        <div class="mt-3.5 flex flex-wrap items-center gap-2" data-no-swipe>
          <!-- eslint-disable svelte/no-navigation-without-resolve -- base path resolved via resolve() in addAsChoreHref -->
          <a
            href={addAsChoreHref}
            class="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:flex-none"
          >
            Add as chore
            <span class="sr-only"> for {item.name} ({item.kidName})</span>
          </a>
          <!-- eslint-enable svelte/no-navigation-without-resolve -->

          <form method="POST" action="?/rejectRequest" onsubmit={handleRejectSubmit}>
            <input type="hidden" name="requestId" value={item.id} />
            <button
              type="submit"
              class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Reject
              <span class="sr-only"> {item.name} ({item.kidName})</span>
            </button>
          </form>
        </div>
      {/if}
    </div>
  </SwipeRow>
</article>
