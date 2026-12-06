<script lang="ts">
  import { CURATED_ICONS } from '$lib/icons';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { ChoreIcon, SwipeRow, formatUsdCents } from '$lib/components/ui';
  import type { ApprovalCompletionItemView } from '$lib/server/family-service';
  import { formatApprovalDateLabel } from './approvals-helpers';

  interface Props {
    item: ApprovalCompletionItemView;
    today: string;
    onApprove: (item: ApprovalCompletionItemView) => void;
    onSendBack: (item: ApprovalCompletionItemView) => void;
  }

  let { item, today, onApprove, onSendBack }: Props = $props();

  const rewardLabel = $derived(formatUsdCents(item.rewardCents));
  const dateLabel = $derived(formatApprovalDateLabel(item.date, today));

  function handleApproveSubmit(event: SubmitEvent): void {
    event.preventDefault();
    onApprove(item);
  }
</script>

<article data-testid={`approval-completion-${item.id}`} class="min-w-0">
  <SwipeRow
    onSwipeRight={() => onApprove(item)}
    onSwipeLeft={() => onSendBack(item)}
    rightLabel={`Approve ${rewardLabel}`}
    leftLabel="Send back"
    rightTone="success"
    leftTone="warning"
    class="border border-border bg-surface shadow-sm"
  >
    <div class="p-4">
      <div class="flex items-start justify-between gap-3">
        <div class="flex min-w-0 items-start gap-3">
          <MemberAvatar avatar={item.kidAvatar} color={item.kidColor} size="sm" />

          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <ChoreIcon
                icon={item.choreIcon}
                options={CURATED_ICONS}
                size="sm"
                class="text-ink-secondary"
              />
              <h3 class="truncate text-base font-bold text-ink">{item.choreName}</h3>
            </div>
            <div
              class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary"
            >
              <span class="font-medium text-ink">{item.kidName}</span>
              <span aria-hidden="true">·</span>
              <span>{dateLabel}</span>
              {#if item.mode === 'race'}
                <span
                  class="rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-ink-secondary"
                >
                  First to finish
                </span>
              {/if}
            </div>
          </div>
        </div>

        <p class="shrink-0 text-base font-bold text-ink tabular-nums">{rewardLabel}</p>
      </div>

      <div class="mt-3.5 flex flex-wrap items-center gap-2" data-no-swipe>
        <form
          method="POST"
          action="?/approveCompletion"
          onsubmit={handleApproveSubmit}
          class="flex-1 sm:flex-none"
        >
          <input type="hidden" name="completionId" value={item.id} />
          <input type="hidden" name="expectedSubmittedAt" value={item.submittedAt} />
          <input type="hidden" name="expectedKidId" value={item.kidId} />
          <button
            type="submit"
            class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:w-auto"
          >
            Approve {rewardLabel}
            <span class="sr-only"> for {item.choreName} ({item.kidName})</span>
          </button>
        </form>

        <button
          type="button"
          onclick={() => onSendBack(item)}
          class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Send back
          <span class="sr-only"> {item.choreName} ({item.kidName})</span>
        </button>
      </div>
    </div>
  </SwipeRow>
</article>
