<script lang="ts">
  import { enhance } from '$app/forms';
  import { BottomSheet, ChoreIcon, IconPicker } from '$lib/components/ui';
  import { CURATED_ICONS, DEFAULT_CHORE_ICON } from '$lib/icons';
  import { HABIT_NAME_MAX_LENGTH } from './habit-form-helpers';

  interface Props {
    open: boolean;
    onSaved?: (message: string) => void;
    onClose?: () => void;
  }

  let { open = $bindable(false), onSaved, onClose }: Props = $props();

  let name = $state('');
  let icon = $state<string>(DEFAULT_CHORE_ICON);
  let submitting = $state(false);
  let errorMessage = $state<string | null>(null);

  $effect(() => {
    if (!open) {
      submitting = false;
      errorMessage = null;
      return;
    }
    name = '';
    icon = DEFAULT_CHORE_ICON;
    submitting = false;
    errorMessage = null;
  });
</script>

<BottomSheet
  bind:open
  title="Add habit"
  description="Add a daily checklist item to the family habit pool. Habits reset each morning and never move money."
  maxWidth="md"
  closeLabel="Close habit editor"
  {onClose}
>
  {#snippet headerPrefix()}
    <span
      class="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent-strong"
    >
      <ChoreIcon {icon} options={CURATED_ICONS} size="md" />
    </span>
  {/snippet}

  {#if errorMessage}
    <div
      role="alert"
      class="mb-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
    >
      {errorMessage}
    </div>
  {/if}

  <form
    id="habit-editor-form"
    method="POST"
    action="?/createHabit"
    use:enhance={() => {
      submitting = true;
      errorMessage = null;

      return async ({ result, update }) => {
        submitting = false;
        if (result.type === 'failure') {
          const data = result.data as { error?: string } | undefined;
          errorMessage = data?.error ?? 'Please check the habit details and try again.';
          return;
        }
        if (result.type === 'success') {
          const data = result.data as { message?: string } | undefined;
          await update();
          open = false;
          if (data?.message) {
            onSaved?.(data.message);
          }
          return;
        }
        await update();
      };
    }}
    class="space-y-5"
  >
    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <label for="habit-editor-name" class="text-sm font-semibold text-ink">Name</label>
        <span class="text-xs text-ink-muted tabular-nums">
          {name.trim().length}/{HABIT_NAME_MAX_LENGTH}
        </span>
      </div>
      <input
        id="habit-editor-name"
        name="name"
        type="text"
        required
        maxlength={HABIT_NAME_MAX_LENGTH}
        bind:value={name}
        placeholder="Brush teeth"
        class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-base text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
      />
    </div>

    <IconPicker
      bind:value={icon}
      options={CURATED_ICONS}
      name="icon"
      label="Icon"
      idPrefix="habit-editor-icon"
    />
  </form>

  {#snippet footer()}
    <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <button
        type="button"
        disabled={submitting}
        onclick={() => {
          open = false;
        }}
        class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
      >
        Cancel
      </button>
      <button
        type="submit"
        form="habit-editor-form"
        disabled={submitting}
        class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-5 py-2 text-sm font-semibold text-on-accent transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
      >
        {submitting ? 'Adding…' : 'Add habit'}
      </button>
    </div>
  {/snippet}
</BottomSheet>
