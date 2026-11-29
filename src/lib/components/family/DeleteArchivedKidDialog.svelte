<script lang="ts">
  import { enhance } from '$app/forms';
  import { Button, Dialog } from 'bits-ui';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import type { FamilyMemberView } from './family-helpers';

  interface Props {
    open: boolean;
    kid: FamilyMemberView | null;
    onDeleted?: (message: string) => void;
  }

  let { open = $bindable(false), kid, onDeleted }: Props = $props();

  let submitting = $state(false);
  let errorMessage = $state<string | null>(null);

  $effect(() => {
    if (!open) {
      submitting = false;
      errorMessage = null;
    }
  });
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]" />
    <Dialog.Content
      class="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[85dvh] w-full max-w-[480px] overflow-y-auto rounded-t-2xl border border-border bg-surface p-5 shadow-xl focus:outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
    >
      {#if kid}
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-3">
            <MemberAvatar avatar={kid.avatar} color={kid.color} size="md" solid />
            <div>
              <Dialog.Title class="text-lg font-bold text-ink">
                Delete {kid.name} permanently?
              </Dialog.Title>
              <Dialog.Description class="text-sm text-ink-secondary">
                This action cannot be undone.
              </Dialog.Description>
            </div>
          </div>

          <Dialog.Close
            aria-label="Close delete confirmation"
            class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-sm font-semibold text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            ✕
          </Dialog.Close>
        </div>

        <p
          class="mt-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm leading-relaxed text-status-danger"
        >
          Deleting <strong>{kid.name}</strong> permanently removes their profile and every record about
          them — chores, completions, requests, cash-outs, goals, ledger entries, days, and celebrations.
        </p>

        {#if errorMessage}
          <div
            role="alert"
            class="mt-3 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-2.5 text-sm font-medium text-status-danger"
          >
            {errorMessage}
          </div>
        {/if}

        <form
          method="POST"
          action="?/deleteArchivedKid"
          use:enhance={() => {
            submitting = true;
            errorMessage = null;
            return async ({ result, update }) => {
              submitting = false;
              if (result.type === 'failure') {
                const data = result.data as { error?: string } | undefined;
                errorMessage = data?.error ?? 'Unable to delete this archived kid right now.';
                return;
              }
              if (result.type === 'success') {
                const data = result.data as { message?: string } | undefined;
                open = false;
                await update();
                if (data?.message) {
                  onDeleted?.(data.message);
                }
                return;
              }
              await update();
            };
          }}
          class="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"
        >
          <input type="hidden" name="kidId" value={kid.id} />

          <Dialog.Close
            type="button"
            class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Cancel
          </Dialog.Close>

          <Button.Root
            type="submit"
            disabled={submitting}
            class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-status-danger px-4 py-2 text-sm font-semibold text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? 'Deleting…' : 'Delete permanently'}
          </Button.Root>
        </form>
      {/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
