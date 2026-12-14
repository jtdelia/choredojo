<script lang="ts">
  import type { AccentColorId } from '$lib/appearance';
  import { BottomSheet, formatUsdCents } from '$lib/components/ui';
  import { computeCashoutSplitPreview, parseCashoutDollarAmountToCents } from './wallet-helpers';

  interface Props {
    open: boolean;
    accent: AccentColorId;
    availableCents: number;
    minCashoutCents: number;
    vaultPct: number;
    onRequested: () => Promise<void> | void;
  }

  let {
    open = $bindable(false),
    accent,
    availableCents,
    minCashoutCents,
    vaultPct,
    onRequested
  }: Props = $props();

  let amount = $state('');
  let submitting = $state(false);
  let errorMessage = $state<string | null>(null);

  const effectiveMinCents = $derived(Math.max(1, minCashoutCents));
  const canRequestAny = $derived(availableCents >= effectiveMinCents);

  const parsedAmount = $derived(
    amount.trim().length > 0 ? parseCashoutDollarAmountToCents(amount) : null
  );

  const preview = $derived(
    parsedAmount && parsedAmount.ok
      ? computeCashoutSplitPreview(parsedAmount.cents, vaultPct)
      : null
  );

  const validationHint = $derived.by(() => {
    if (!canRequestAny) {
      return minCashoutCents > 0
        ? `You need at least ${formatUsdCents(minCashoutCents)} available to request a cash-out.`
        : 'You need money in Available before requesting a cash-out.';
    }
    if (!parsedAmount || !parsedAmount.ok) {
      return null;
    }
    if (parsedAmount.cents < minCashoutCents) {
      return `Minimum cash-out is ${formatUsdCents(minCashoutCents)}.`;
    }
    if (parsedAmount.cents > availableCents) {
      return `You can cash out up to ${formatUsdCents(availableCents)}.`;
    }
    return null;
  });

  const canSubmit = $derived(
    !submitting &&
      canRequestAny &&
      parsedAmount !== null &&
      parsedAmount.ok &&
      parsedAmount.cents >= minCashoutCents &&
      parsedAmount.cents <= availableCents
  );

  function resetForm(): void {
    amount = '';
    errorMessage = null;
    submitting = false;
  }

  function fillAllAvailable(): void {
    if (availableCents <= 0) {
      return;
    }
    amount = (availableCents / 100).toFixed(2);
    errorMessage = null;
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (submitting) {
      return;
    }

    const parsed = parseCashoutDollarAmountToCents(amount);
    if (!parsed.ok) {
      errorMessage = parsed.error;
      return;
    }
    if (parsed.cents < minCashoutCents) {
      errorMessage = `Cash-out must be at least ${formatUsdCents(minCashoutCents)}.`;
      return;
    }
    if (parsed.cents > availableCents) {
      errorMessage = `Cash-out cannot exceed your available ${formatUsdCents(Math.max(0, availableCents))}.`;
      return;
    }

    errorMessage = null;
    submitting = true;
    try {
      const response = await fetch('/api/kid/wallet/cashouts', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json'
        },
        body: JSON.stringify({ amountCents: parsed.cents })
      });
      const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      submitting = false;

      if (!response.ok || payload.ok !== true) {
        errorMessage =
          typeof payload.error === 'string' && payload.error.length > 0
            ? payload.error
            : 'Unable to request cash-out right now. Please try again.';
        return;
      }

      open = false;
      resetForm();
      await onRequested();
    } catch {
      submitting = false;
      errorMessage = 'Unable to reach ChoreDojo. Check your connection and try again.';
    }
  }
</script>

<BottomSheet
  bind:open
  title="Cash out"
  description="Ask a parent for real cash from your Available money."
  {accent}
  onClose={resetForm}
>
  <form
    id="kid-cashout-form"
    method="POST"
    action="?/requestCashout"
    onsubmit={handleSubmit}
    class="space-y-4"
  >
    <div class="grid grid-cols-2 gap-2.5">
      <div class="rounded-xl border border-border bg-surface-subtle/60 p-3">
        <p class="text-[11px] font-semibold tracking-wide text-ink-muted uppercase">Available</p>
        <p
          data-testid="cashout-sheet-available"
          class="mt-0.5 text-lg font-extrabold text-ink tabular-nums"
        >
          {formatUsdCents(availableCents)}
        </p>
      </div>
      <div class="rounded-xl border border-border bg-surface-subtle/60 p-3">
        <p class="text-[11px] font-semibold tracking-wide text-ink-muted uppercase">Minimum</p>
        <p
          data-testid="cashout-sheet-minimum"
          class="mt-0.5 text-lg font-extrabold text-ink tabular-nums"
        >
          {minCashoutCents > 0 ? formatUsdCents(minCashoutCents) : 'No min'}
        </p>
      </div>
    </div>

    {#if errorMessage}
      <div
        role="alert"
        class="rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-2.5 text-sm font-medium text-status-danger"
      >
        {errorMessage}
      </div>
    {/if}

    {#if !canRequestAny}
      <p
        data-testid="cashout-unavailable-message"
        class="rounded-xl border border-border bg-surface-subtle px-3.5 py-3 text-sm text-ink-secondary"
      >
        {validationHint}
      </p>
    {:else}
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <label for="kid-cashout-amount" class="block text-sm font-medium text-ink">
            Amount to cash out
          </label>
          <button
            type="button"
            onclick={fillAllAvailable}
            data-testid="cashout-fill-max"
            class="inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-bold text-accent-strong hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Cash out all ({formatUsdCents(availableCents)})
          </button>
        </div>

        <div class="relative">
          <span
            aria-hidden="true"
            class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-base font-bold text-ink-muted"
          >
            $
          </span>
          <input
            id="kid-cashout-amount"
            name="amount"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            required
            bind:value={amount}
            oninput={() => {
              if (errorMessage) {
                errorMessage = null;
              }
            }}
            placeholder={minCashoutCents > 0 ? (minCashoutCents / 100).toFixed(2) : '5.00'}
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-3.5 pl-8 text-base font-semibold text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
        </div>

        {#if validationHint}
          <p class="text-xs font-medium text-status-danger">{validationHint}</p>
        {/if}
      </div>

      <section
        aria-label="Cash-out split preview"
        data-testid="cashout-split-preview"
        class="rounded-xl border border-accent/25 bg-accent-soft/40 p-3.5"
      >
        <p class="text-xs font-bold tracking-wide text-accent-strong uppercase">
          How your cash-out splits
        </p>

        {#if preview}
          <dl class="mt-2.5 space-y-1.5 text-sm">
            <div class="flex items-center justify-between gap-2">
              <dt class="text-ink-secondary">Cash handed to you</dt>
              <dd
                data-testid="cashout-preview-kid-cash"
                class="font-extrabold text-ink tabular-nums"
              >
                {formatUsdCents(preview.kidCashCents)}
              </dd>
            </div>
            <div class="flex items-center justify-between gap-2">
              <dt class="text-ink-secondary">To your Vault ({vaultPct}%)</dt>
              <dd data-testid="cashout-preview-vault-share" class="font-bold text-ink tabular-nums">
                {formatUsdCents(preview.vaultShareCents)}
              </dd>
            </div>
            <div class="flex items-center justify-between gap-2 border-t border-border pt-1.5">
              <dt class="font-semibold text-ink">Total from Available</dt>
              <dd class="font-extrabold text-accent-strong tabular-nums">
                {formatUsdCents(preview.amountCents)}
              </dd>
            </div>
          </dl>
        {:else}
          <p class="mt-1.5 text-xs text-ink-secondary">
            Enter an amount to see how much real cash you get and how much goes into your Vault ({vaultPct}%).
          </p>
        {/if}
      </section>
    {/if}
  </form>

  {#snippet footer()}
    <button
      type="submit"
      form="kid-cashout-form"
      disabled={!canSubmit}
      data-testid="cashout-submit-button"
      class="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-accent px-5 py-3 text-base font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
    >
      {submitting
        ? 'Requesting…'
        : preview
          ? `Request ${formatUsdCents(preview.amountCents)} cash-out`
          : 'Request cash-out'}
    </button>
  {/snippet}
</BottomSheet>
