<script lang="ts">
  import { CURATED_ICONS } from '$lib/icons';
  import { BottomSheet, ChoreIcon } from '$lib/components/ui';
  import type { ApprovalCompletionItemView } from '$lib/server/family-service';
  import { COMPLETION_SEND_BACK_REASON_MAX_LENGTH } from './approvals-helpers';

  interface Props {
    open: boolean;
    item: ApprovalCompletionItemView | null;
    onConfirm: (item: ApprovalCompletionItemView, reason?: string) => void;
  }

  let { open = $bindable(false), item, onConfirm }: Props = $props();

  let reason = $state('');

  $effect(() => {
    if (!open) {
      reason = '';
    }
  });

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault();
    if (!item) {
      return;
    }
    const trimmed = reason.trim();
    const target = item;
    open = false;
    onConfirm(target, trimmed.length > 0 ? trimmed : undefined);
  }
</script>

<BottomSheet
  bind:open
  title="Send chore back"
  description={item ? `${item.choreName} · ${item.kidName}` : undefined}
  accent={item?.kidColor}
  maxWidth="sm"
>
  {#snippet headerPrefix()}
    {#if item}
      <div
        data-accent={item.kidColor}
        class="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent-strong"
      >
        <ChoreIcon icon={item.choreIcon} options={CURATED_ICONS} size="md" />
      </div>
    {/if}
  {/snippet}

  <form
    id="send-back-reason-form"
    method="POST"
    action="?/sendBackCompletion"
    onsubmit={handleSubmit}
    class="space-y-3"
  >
    {#if item}
      <input type="hidden" name="completionId" value={item.id} />
      <input type="hidden" name="expectedSubmittedAt" value={item.submittedAt} />
      <input type="hidden" name="expectedKidId" value={item.kidId} />
    {/if}

    <div>
      <label for="send-back-reason-input" class="block text-sm font-semibold text-ink">
        Reason <span class="font-normal text-ink-muted">(optional)</span>
      </label>
      <p class="mt-0.5 text-xs text-ink-secondary">
        Your kid will see this note and can redo the chore.
      </p>
      <textarea
        id="send-back-reason-input"
        name="reason"
        rows="3"
        maxlength={COMPLETION_SEND_BACK_REASON_MAX_LENGTH}
        bind:value={reason}
        placeholder="e.g., Please put shoes away too"
        class="mt-2 w-full rounded-xl border border-border-strong bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      ></textarea>
      <div class="mt-1 flex justify-end text-xs text-ink-muted tabular-nums">
        {reason.trim().length}/{COMPLETION_SEND_BACK_REASON_MAX_LENGTH}
      </div>
    </div>
  </form>

  {#snippet footer()}
    <div class="flex items-center justify-end gap-2">
      <button
        type="button"
        onclick={() => {
          open = false;
        }}
        class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Cancel
      </button>
      <button
        type="submit"
        form="send-back-reason-form"
        class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Send back
      </button>
    </div>
  {/snippet}
</BottomSheet>
