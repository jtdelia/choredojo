<script lang="ts">
  import type { AccentColorId } from '$lib/appearance';
  import { BottomSheet, formatUsdCents } from '$lib/components/ui';
  import type { KidWalletGoalItemView } from '$lib/server/family-service';
  import { depositToKidGoalRequest } from './kid-wallet-actions';
  import { computeGoalDepositPreview, parseGoalDepositInputToCents } from './wallet-helpers';

  interface Props {
    open: boolean;
    accent: AccentColorId;
    goal: KidWalletGoalItemView | null;
    availableCents: number;
    onDeposited: () => Promise<void> | void;
  }

  let { open = $bindable(false), accent, goal, availableCents, onDeposited }: Props = $props();

  let amount = $state('');
  let depositId = $state('');
  let submitting = $state(false);
  let errorMessage = $state<string | null>(null);
  let initializedForGoalId = $state<string | null>(null);

  function generateDepositId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `dep_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  const remainingCents = $derived(goal ? goal.remainingCents : 0);
  const maxDepositCents = $derived(Math.max(0, Math.min(availableCents, remainingCents)));
  const parsedInput = $derived(parseGoalDepositInputToCents(amount));
  const preview = $derived(
    parsedInput.ok
      ? computeGoalDepositPreview(parsedInput.cents, availableCents, remainingCents)
      : null
  );

  const quickPresets = $derived.by(() => {
    const candidates = [100, 200, 500, maxDepositCents].filter(
      (cents) => cents > 0 && cents <= maxDepositCents
    );
    return [...new Set(candidates)].sort((a, b) => a - b);
  });

  $effect(() => {
    if (!open || !goal) {
      initializedForGoalId = null;
      return;
    }
    if (initializedForGoalId !== goal.id) {
      initializedForGoalId = goal.id;
      const initialCents = Math.max(0, Math.min(availableCents, goal.remainingCents));
      amount = initialCents > 0 ? (initialCents / 100).toFixed(2) : '';
      depositId = generateDepositId();
      errorMessage = null;
      submitting = false;
    }
  });

  function handleAmountInput(): void {
    errorMessage = null;
    depositId = generateDepositId();
  }

  function selectPreset(cents: number): void {
    amount = (cents / 100).toFixed(2);
    errorMessage = null;
    depositId = generateDepositId();
  }

  function handleClose(): void {
    errorMessage = null;
    submitting = false;
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!goal || submitting) {
      return;
    }
    if (goal.reached) {
      errorMessage = 'This goal has already reached its target.';
      return;
    }
    if (maxDepositCents <= 0) {
      errorMessage = 'You do not have enough available money right now.';
      return;
    }

    const parsed = parseGoalDepositInputToCents(amount);
    if (!parsed.ok) {
      errorMessage = parsed.error;
      return;
    }

    const currentDepositId = depositId || generateDepositId();
    depositId = currentDepositId;

    errorMessage = null;
    submitting = true;
    const result = await depositToKidGoalRequest({
      goalId: goal.id,
      amountCents: parsed.cents,
      depositId: currentDepositId
    });
    submitting = false;

    if (!result.ok) {
      errorMessage = result.error;
      return;
    }

    depositId = generateDepositId();
    open = false;
    await onDeposited();
  }
</script>

<BottomSheet
  bind:open
  title={goal ? `Add money to ${goal.name}` : 'Add money'}
  description="Move money from Available into this goal."
  {accent}
  onClose={handleClose}
>
  {#if goal}
    <form id="kid-goal-deposit-form" onsubmit={handleSubmit} class="space-y-4">
      {#if errorMessage}
        <div
          role="alert"
          data-testid="goal-deposit-error"
          class="rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-2.5 text-sm font-medium text-status-danger"
        >
          {errorMessage}
        </div>
      {/if}

      <div class="grid grid-cols-2 gap-2.5">
        <div
          data-testid="goal-deposit-available"
          class="rounded-xl border border-border bg-surface-subtle/60 p-3"
        >
          <p class="text-xs font-semibold tracking-wide text-ink-muted uppercase">Available</p>
          <p class="mt-0.5 text-lg font-bold text-ink tabular-nums">
            {formatUsdCents(availableCents)}
          </p>
        </div>

        <div
          data-testid="goal-deposit-remaining"
          class="rounded-xl border border-border bg-surface-subtle/60 p-3"
        >
          <p class="text-xs font-semibold tracking-wide text-ink-muted uppercase">Left to target</p>
          <p class="mt-0.5 text-lg font-bold text-ink tabular-nums">
            {formatUsdCents(remainingCents)}
          </p>
        </div>
      </div>

      {#if goal.reached}
        <div
          data-testid="goal-deposit-reached-notice"
          class="rounded-xl border border-status-success/30 bg-status-success-soft px-3.5 py-3 text-sm font-medium text-status-success"
        >
          This goal has already reached its {formatUsdCents(goal.targetCents)} target.
        </div>
      {:else if maxDepositCents <= 0}
        <div
          data-testid="goal-deposit-unavailable-notice"
          class="rounded-xl border border-status-warning/30 bg-status-warning-soft px-3.5 py-3 text-sm font-medium text-status-warning"
        >
          No Available money to add right now. Finish a chore or wait for a parent to approve one.
        </div>
      {:else}
        <div class="space-y-2">
          <label for="kid-goal-deposit-amount" class="block text-sm font-medium text-ink">
            Amount to add (up to {formatUsdCents(maxDepositCents)})
          </label>

          {#if quickPresets.length > 0}
            <div class="flex flex-wrap gap-2" role="group" aria-label="Deposit presets">
              {#each quickPresets as presetCents (presetCents)}
                {@const presetDollars = (presetCents / 100).toFixed(2)}
                {@const selected = amount.trim() === presetDollars}
                <button
                  type="button"
                  onclick={() => selectPreset(presetCents)}
                  aria-pressed={selected}
                  class={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border px-3 text-sm font-bold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    selected
                      ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                      : 'border-border bg-canvas text-ink hover:bg-surface-subtle'
                  }`}
                >
                  {presetCents === maxDepositCents
                    ? `Max (${formatUsdCents(presetCents)})`
                    : formatUsdCents(presetCents)}
                </button>
              {/each}
            </div>
          {/if}

          <div class="relative">
            <span
              aria-hidden="true"
              class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-base font-bold text-ink-muted"
            >
              $
            </span>
            <input
              id="kid-goal-deposit-amount"
              name="amount"
              type="text"
              inputmode="decimal"
              required
              bind:value={amount}
              oninput={handleAmountInput}
              placeholder={(maxDepositCents / 100).toFixed(2)}
              class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-3.5 pl-8 text-base font-semibold text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
            />
          </div>

          {#if preview && preview.cappedBy !== 'none'}
            <p
              data-testid="goal-deposit-cap-notice"
              class="rounded-xl border border-accent/30 bg-accent-soft px-3 py-2 text-xs font-semibold text-accent-strong tabular-nums"
            >
              {#if preview.cappedBy === 'available'}
                Capped at {formatUsdCents(preview.appliedCents)} (your Available money).
              {:else if preview.cappedBy === 'remaining'}
                Capped at {formatUsdCents(preview.appliedCents)} (the amount left to reach this goal).
              {:else}
                Capped at {formatUsdCents(preview.appliedCents)}.
              {/if}
            </p>
          {/if}
        </div>
      {/if}
    </form>
  {/if}

  {#snippet footer()}
    <button
      type="submit"
      form="kid-goal-deposit-form"
      disabled={submitting || !goal || goal.reached || maxDepositCents <= 0}
      data-testid="goal-deposit-submit"
      class="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-accent px-5 py-3 text-base font-bold text-on-accent tabular-nums transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
    >
      {#if submitting}
        Adding…
      {:else if preview && preview.appliedCents > 0}
        Add {formatUsdCents(preview.appliedCents)}
      {:else}
        Add money
      {/if}
    </button>
  {/snippet}
</BottomSheet>
