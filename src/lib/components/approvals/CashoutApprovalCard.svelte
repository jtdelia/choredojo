<script lang="ts">
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { SwipeRow, formatUsdCents } from '$lib/components/ui';
  import type { ApprovalCashoutItemView } from '$lib/server/family-service';

  interface Props {
    item: ApprovalCashoutItemView;
    onApprove: (item: ApprovalCashoutItemView) => void;
    onDeny: (item: ApprovalCashoutItemView) => void;
  }

  let { item, onApprove, onDeny }: Props = $props();

  const amountLabel = $derived(formatUsdCents(item.amountCents));
  const kidCashLabel = $derived(formatUsdCents(item.kidCashCents));
  const vaultShareLabel = $derived(formatUsdCents(item.vaultShareCents));

  function handleApproveSubmit(event: SubmitEvent): void {
    event.preventDefault();
    onApprove(item);
  }

  function handleDenySubmit(event: SubmitEvent): void {
    event.preventDefault();
    onDeny(item);
  }
</script>

<article data-testid={`approval-cashout-${item.id}`} class="min-w-0">
  <SwipeRow
    onSwipeRight={() => onApprove(item)}
    onSwipeLeft={() => onDeny(item)}
    rightLabel={`Approve ${amountLabel}`}
    leftLabel="Deny"
    rightTone="success"
    leftTone="danger"
    class="border border-border bg-surface shadow-sm"
  >
    <div class="p-4">
      <div class="flex items-start justify-between gap-3">
        <div class="flex min-w-0 items-start gap-3">
          <MemberAvatar avatar={item.kidAvatar} color={item.kidColor} size="sm" />

          <div class="min-w-0">
            <h3 class="truncate text-base font-bold text-ink">Cash-out request</h3>
            <div
              class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary"
            >
              <span class="font-medium text-ink">{item.kidName}</span>
              <span aria-hidden="true">·</span>
              <span
                class="rounded-full bg-status-warning-soft px-2 py-0.5 text-[11px] font-semibold text-status-warning"
              >
                Cash-out
              </span>
            </div>
          </div>
        </div>

        <p class="shrink-0 text-base font-bold text-ink tabular-nums">{amountLabel}</p>
      </div>

      <dl
        data-testid="cashout-approval-split"
        class="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-border bg-surface-subtle/60 px-3 py-2.5 text-xs"
      >
        <div>
          <dt class="font-medium text-ink-muted">Cash to {item.kidName}</dt>
          <dd
            data-testid="cashout-approval-kid-cash"
            class="mt-0.5 text-sm font-bold text-ink tabular-nums"
          >
            {kidCashLabel}
          </dd>
        </div>
        <div>
          <dt class="font-medium text-ink-muted">To Vault</dt>
          <dd
            data-testid="cashout-approval-vault-share"
            class="mt-0.5 text-sm font-bold text-ink tabular-nums"
          >
            {vaultShareLabel}
          </dd>
        </div>
      </dl>

      <div class="mt-3.5 flex flex-wrap items-center gap-2" data-no-swipe>
        <form
          method="POST"
          action="?/approveCashout"
          onsubmit={handleApproveSubmit}
          class="flex-1 sm:flex-none"
        >
          <input type="hidden" name="cashoutId" value={item.id} />
          <button
            type="submit"
            class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:w-auto"
          >
            Approve
            <span class="sr-only"> {amountLabel} cash-out for {item.kidName}</span>
          </button>
        </form>

        <form method="POST" action="?/denyCashout" onsubmit={handleDenySubmit}>
          <input type="hidden" name="cashoutId" value={item.id} />
          <button
            type="submit"
            class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Deny
            <span class="sr-only"> {amountLabel} cash-out for {item.kidName}</span>
          </button>
        </form>
      </div>
    </div>
  </SwipeRow>
</article>
