<script lang="ts">
  import type { AccentColorId } from '$lib/appearance';
  import { BottomSheet, formatUsdCents } from '$lib/components/ui';
  import type { KidWalletGoalItemView } from '$lib/server/family-service';
  import { createKidGoalRequest, updateKidGoalRequest } from './kid-wallet-actions';
  import { GOAL_NAME_MAX_LENGTH, parseGoalTargetToCents } from './wallet-helpers';

  interface Props {
    open: boolean;
    accent: AccentColorId;
    goal: KidWalletGoalItemView | null;
    onSaved: () => Promise<void> | void;
  }

  let { open = $bindable(false), accent, goal, onSaved }: Props = $props();

  let name = $state('');
  let target = $state('10.00');
  let submitting = $state(false);
  let errorMessage = $state<string | null>(null);

  const isEditing = $derived(goal !== null);
  const minTargetCents = $derived(goal ? Math.max(1, goal.balanceCents) : 1);

  $effect(() => {
    if (open) {
      if (goal) {
        name = goal.name;
        target = (goal.targetCents / 100).toFixed(2);
      } else {
        name = '';
        target = '10.00';
      }
      errorMessage = null;
      submitting = false;
    }
  });

  function handleClose(): void {
    errorMessage = null;
    submitting = false;
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (submitting) {
      return;
    }

    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      errorMessage = 'Enter a name for your goal.';
      return;
    }
    if (trimmedName.length > GOAL_NAME_MAX_LENGTH) {
      errorMessage = `Goal name must be ${GOAL_NAME_MAX_LENGTH} characters or fewer.`;
      return;
    }

    const parsedTarget = parseGoalTargetToCents(target, goal ? goal.balanceCents : 0);
    if (!parsedTarget.ok) {
      errorMessage = parsedTarget.error;
      return;
    }

    errorMessage = null;
    submitting = true;
    const result = goal
      ? await updateKidGoalRequest({
          goalId: goal.id,
          name: trimmedName,
          targetCents: parsedTarget.cents
        })
      : await createKidGoalRequest({
          name: trimmedName,
          targetCents: parsedTarget.cents
        });
    submitting = false;

    if (!result.ok) {
      errorMessage = result.error;
      return;
    }

    open = false;
    await onSaved();
  }
</script>

<BottomSheet
  bind:open
  title={isEditing ? 'Edit goal' : 'New goal'}
  description={isEditing
    ? 'Rename your goal or change its target amount.'
    : 'Pick something to save up for and set your target.'}
  {accent}
  onClose={handleClose}
>
  <form id="kid-goal-editor-form" onsubmit={handleSubmit} class="space-y-4">
    {#if errorMessage}
      <div
        role="alert"
        data-testid="goal-editor-error"
        class="rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-2.5 text-sm font-medium text-status-danger"
      >
        {errorMessage}
      </div>
    {/if}

    <div class="space-y-1.5">
      <label for="kid-goal-name" class="block text-sm font-medium text-ink">Goal name</label>
      <input
        id="kid-goal-name"
        name="name"
        type="text"
        required
        maxlength={GOAL_NAME_MAX_LENGTH}
        bind:value={name}
        placeholder="e.g., Lego Starfighter"
        class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-base text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
      />
    </div>

    <div class="space-y-1.5">
      <label for="kid-goal-target" class="block text-sm font-medium text-ink">Target amount</label>
      <div class="relative">
        <span
          aria-hidden="true"
          class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-base font-bold text-ink-muted"
        >
          $
        </span>
        <input
          id="kid-goal-target"
          name="target"
          type="text"
          inputmode="decimal"
          required
          bind:value={target}
          placeholder="10.00"
          class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-3.5 pl-8 text-base font-semibold text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
        />
      </div>
      {#if goal && goal.balanceCents > 0}
        <p class="text-xs text-ink-secondary tabular-nums">
          You already have {formatUsdCents(goal.balanceCents)} saved, so the target must be at least {formatUsdCents(
            minTargetCents
          )}.
        </p>
      {:else}
        <p class="text-xs text-ink-secondary">Enter any amount from $0.01 up to $10,000.00.</p>
      {/if}
    </div>
  </form>

  {#snippet footer()}
    <button
      type="submit"
      form="kid-goal-editor-form"
      disabled={submitting}
      data-testid="goal-editor-submit"
      class="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-accent px-5 py-3 text-base font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
    >
      {#if submitting}
        {isEditing ? 'Saving…' : 'Creating…'}
      {:else}
        {isEditing ? 'Save changes' : 'Create goal'}
      {/if}
    </button>
  {/snippet}
</BottomSheet>
