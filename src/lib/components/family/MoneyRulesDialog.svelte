<script lang="ts">
  import { enhance } from '$app/forms';
  import { Button, Dialog } from 'bits-ui';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { formatUsdCents } from '$lib/components/ui';
  import {
    ADJUSTMENT_NOTE_MAX_LENGTH,
    formatCentsForDollarInput,
    MANUAL_ADJUSTMENT_MAX_CENTS,
    MIN_CASHOUT_PRESET_CENTS,
    parsePositiveDollarInput,
    VAULT_PCT_PRESETS,
    type FamilyMemberView
  } from './family-helpers';

  type DialogTab = 'rules' | 'vault' | 'adjust';

  interface Props {
    open: boolean;
    kid: FamilyMemberView | null;
    onSaved?: (message: string) => void;
  }

  let { open = $bindable(false), kid, onSaved }: Props = $props();

  let activeTab = $state<DialogTab>('rules');
  let submitting = $state(false);
  let errorMessage = $state<string | null>(null);

  // Rules tab state
  let vaultPct = $state('20');
  let minCashout = $state('0.00');
  let allowNegative = $state(false);

  // Vault tab state
  let vaultMode = $state<'release' | 'payout'>('release');
  let vaultAmount = $state('');
  let vaultNote = $state('');
  let vaultOperationId = $state('');

  // Adjustment tab state
  let adjustmentDirection = $state<'credit' | 'debit'>('credit');
  let adjustmentAmount = $state('');
  let adjustmentNote = $state('');
  let adjustmentOperationId = $state('');

  let initializedForKidId = $state<string | null>(null);

  function generateOperationId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `op_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  const adjustmentPreview = $derived.by(() => {
    if (!kid) {
      return null;
    }
    const parsed = parsePositiveDollarInput(adjustmentAmount, {
      label: 'Adjustment amount',
      maxCents: MANUAL_ADJUSTMENT_MAX_CENTS
    });
    if (!parsed.ok) {
      return null;
    }
    const signed = adjustmentDirection === 'credit' ? parsed.cents : -parsed.cents;
    const nextSpendableCents = kid.spendableCents + signed;
    const blockedByRule =
      adjustmentDirection === 'debit' && !kid.allowNegative && nextSpendableCents < 0;
    return {
      nextSpendableCents,
      blockedByRule
    };
  });

  $effect(() => {
    if (!open || !kid) {
      submitting = false;
      errorMessage = null;
      initializedForKidId = null;
      return;
    }

    if (initializedForKidId !== kid.id) {
      initializedForKidId = kid.id;
      activeTab = 'rules';
      errorMessage = null;
      vaultPct = String(kid.vaultPct);
      minCashout = formatCentsForDollarInput(kid.minCashoutCents);
      allowNegative = kid.allowNegative;
      vaultMode = 'release';
      vaultAmount = kid.vaultCents > 0 ? formatCentsForDollarInput(kid.vaultCents) : '';
      vaultNote = '';
      vaultOperationId = generateOperationId();
      adjustmentDirection = 'credit';
      adjustmentAmount = '';
      adjustmentNote = '';
      adjustmentOperationId = generateOperationId();
    }
  });

  function switchTab(next: DialogTab): void {
    activeTab = next;
    errorMessage = null;
  }

  function makeFormEnhancer(fallbackError: string) {
    return () => {
      submitting = true;
      errorMessage = null;
      return async ({
        result,
        update
      }: {
        result: { type: string; data?: Record<string, unknown> };
        update: () => Promise<void>;
      }) => {
        submitting = false;
        if (result.type === 'failure') {
          errorMessage = typeof result.data?.error === 'string' ? result.data.error : fallbackError;
          return;
        }
        if (result.type === 'success') {
          const message = typeof result.data?.message === 'string' ? result.data.message : null;
          vaultOperationId = generateOperationId();
          adjustmentOperationId = generateOperationId();
          open = false;
          await update();
          if (message) {
            onSaved?.(message);
          }
          return;
        }
        await update();
      };
    };
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]" />
    <Dialog.Content
      data-accent={kid?.color ?? 'ocean'}
      class="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[90dvh] w-full max-w-[480px] overflow-y-auto rounded-t-2xl border border-border bg-surface p-5 shadow-xl focus:outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
    >
      {#if kid}
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-3">
            <MemberAvatar avatar={kid.avatar} color={kid.color} size="md" solid />
            <div>
              <Dialog.Title class="text-lg font-bold text-ink">
                Money &amp; Vault for {kid.name}
              </Dialog.Title>
              <Dialog.Description class="text-sm text-ink-secondary">
                Configure rules, release or pay out Vault balance, or record an adjustment.
              </Dialog.Description>
            </div>
          </div>

          <Dialog.Close
            aria-label="Close money and Vault dialog"
            class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-sm font-semibold text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            ✕
          </Dialog.Close>
        </div>

        <!-- Live balances summary -->
        <div class="mt-4 grid grid-cols-2 gap-2">
          <div class="rounded-xl border border-border bg-canvas px-3.5 py-2.5">
            <p class="text-xs font-medium text-ink-secondary">Spendable</p>
            <p
              data-testid="money-dialog-spendable"
              class={`mt-0.5 text-base font-bold tabular-nums ${
                kid.spendableCents < 0 ? 'text-status-danger' : 'text-ink'
              }`}
            >
              {formatUsdCents(kid.spendableCents)}
            </p>
          </div>
          <div class="rounded-xl border border-border bg-canvas px-3.5 py-2.5">
            <p class="text-xs font-medium text-ink-secondary">Vault</p>
            <p
              data-testid="money-dialog-vault"
              class="mt-0.5 text-base font-bold text-ink tabular-nums"
            >
              {formatUsdCents(kid.vaultCents)}
            </p>
          </div>
        </div>

        <!-- Tab switcher -->
        <div
          role="tablist"
          aria-label="Money management sections"
          class="mt-4 grid grid-cols-3 gap-1.5 rounded-xl bg-surface-subtle p-1"
        >
          <button
            type="button"
            role="tab"
            id="money-tab-rules"
            aria-selected={activeTab === 'rules'}
            aria-controls="money-panel-rules"
            onclick={() => switchTab('rules')}
            class={`min-h-[44px] rounded-lg px-2.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              activeTab === 'rules'
                ? 'bg-surface text-ink shadow-sm'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Rules
          </button>
          <button
            type="button"
            role="tab"
            id="money-tab-vault"
            aria-selected={activeTab === 'vault'}
            aria-controls="money-panel-vault"
            onclick={() => switchTab('vault')}
            class={`min-h-[44px] rounded-lg px-2.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              activeTab === 'vault'
                ? 'bg-surface text-ink shadow-sm'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Vault
          </button>
          <button
            type="button"
            role="tab"
            id="money-tab-adjust"
            aria-selected={activeTab === 'adjust'}
            aria-controls="money-panel-adjust"
            onclick={() => switchTab('adjust')}
            class={`min-h-[44px] rounded-lg px-2.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              activeTab === 'adjust'
                ? 'bg-surface text-ink shadow-sm'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Adjust
          </button>
        </div>

        {#if errorMessage}
          <div
            role="alert"
            class="mt-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
          >
            {errorMessage}
          </div>
        {/if}

        <!-- Panel 1: Money Rules -->
        {#if activeTab === 'rules'}
          <div id="money-panel-rules" role="tabpanel" aria-labelledby="money-tab-rules">
            <form
              method="POST"
              action="?/updateMoneyRules"
              use:enhance={makeFormEnhancer('Please check the money rules and try again.')}
              class="mt-4 space-y-4"
            >
              <input type="hidden" name="kidId" value={kid.id} />

              <div class="space-y-2">
                <label for="money-vault-pct" class="block text-sm font-medium text-ink">
                  Vault share (%)
                </label>
                <div class="relative">
                  <input
                    id="money-vault-pct"
                    name="vaultPct"
                    type="number"
                    inputmode="numeric"
                    min={0}
                    max={100}
                    step={1}
                    required
                    bind:value={vaultPct}
                    class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-9 pl-3.5 text-sm font-semibold text-ink tabular-nums focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                  />
                  <span
                    aria-hidden="true"
                    class="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-sm font-semibold text-ink-muted"
                  >
                    %
                  </span>
                </div>
                <div
                  class="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label="Quick Vault percentages"
                >
                  {#each VAULT_PCT_PRESETS as preset (preset)}
                    <button
                      type="button"
                      onclick={() => {
                        vaultPct = String(preset);
                      }}
                      class={`inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3 text-xs font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                        vaultPct.trim() === String(preset)
                          ? 'border-accent bg-accent-soft text-accent-strong'
                          : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                      }`}
                    >
                      {preset}%
                    </button>
                  {/each}
                </div>
                <p class="text-xs text-ink-secondary">
                  Share moved to the Vault when a cash-out is approved (rounded down to the cent).
                </p>
              </div>

              <div class="space-y-2">
                <label for="money-min-cashout" class="block text-sm font-medium text-ink">
                  Minimum cash-out (USD)
                </label>
                <div class="relative">
                  <span
                    aria-hidden="true"
                    class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-semibold text-ink-muted"
                  >
                    $
                  </span>
                  <input
                    id="money-min-cashout"
                    name="minCashout"
                    type="text"
                    inputmode="decimal"
                    required
                    bind:value={minCashout}
                    placeholder="0.00"
                    class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-3.5 pl-7 text-sm font-semibold text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                  />
                </div>
                <div
                  class="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label="Quick minimum cash-out amounts"
                >
                  {#each MIN_CASHOUT_PRESET_CENTS as presetCents (presetCents)}
                    {@const presetStr = formatCentsForDollarInput(presetCents)}
                    <button
                      type="button"
                      onclick={() => {
                        minCashout = presetStr;
                      }}
                      class={`inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3 text-xs font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                        minCashout.trim() === presetStr
                          ? 'border-accent bg-accent-soft text-accent-strong'
                          : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                      }`}
                    >
                      {presetCents === 0 ? '$0 (none)' : formatUsdCents(presetCents)}
                    </button>
                  {/each}
                </div>
              </div>

              <fieldset class="space-y-2">
                <legend class="text-sm font-medium text-ink">Allow negative balance</legend>
                <div class="grid grid-cols-2 gap-2">
                  <label
                    class={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                      !allowNegative
                        ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                        : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                    }`}
                  >
                    <input
                      type="radio"
                      name="allowNegative"
                      value="false"
                      checked={!allowNegative}
                      onchange={() => {
                        allowNegative = false;
                      }}
                      class="sr-only"
                    />
                    <span>Off (stop at $0)</span>
                  </label>

                  <label
                    class={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                      allowNegative
                        ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                        : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                    }`}
                  >
                    <input
                      type="radio"
                      name="allowNegative"
                      value="true"
                      checked={allowNegative}
                      onchange={() => {
                        allowNegative = true;
                      }}
                      class="sr-only"
                    />
                    <span>On (can go negative)</span>
                  </label>
                </div>
                <p class="text-xs text-ink-secondary">
                  {#if allowNegative}
                    Penalties and parent debits can take spendable below $0.00, and future earnings
                    pay it off first.
                  {:else}
                    Parent debits that would take spendable below $0.00 are refused.
                  {/if}
                </p>
              </fieldset>

              <div class="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Dialog.Close
                  type="button"
                  class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Cancel
                </Dialog.Close>

                <Button.Root
                  type="submit"
                  disabled={submitting}
                  class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-5 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting ? 'Saving…' : 'Save money rules'}
                </Button.Root>
              </div>
            </form>
          </div>
        {/if}

        <!-- Panel 2: Vault Release / Pay out -->
        {#if activeTab === 'vault'}
          <div id="money-panel-vault" role="tabpanel" aria-labelledby="money-tab-vault">
            <form
              method="POST"
              action={vaultMode === 'release' ? '?/releaseVault' : '?/payoutVault'}
              use:enhance={makeFormEnhancer('Could not complete the Vault action.')}
              class="mt-4 space-y-4"
            >
              <input type="hidden" name="kidId" value={kid.id} />
              <input type="hidden" name="operationId" value={vaultOperationId} />

              {#if kid.vaultCents === 0}
                <p class="rounded-xl bg-surface-subtle px-3.5 py-3 text-sm text-ink-secondary">
                  {kid.name}'s Vault is currently empty ($0.00). Vault money arrives from the Vault
                  share of approved cash-outs or goal transfers.
                </p>
              {:else}
                <fieldset class="space-y-2">
                  <legend class="text-sm font-medium text-ink">Vault action</legend>
                  <div class="grid grid-cols-2 gap-2">
                    <label
                      class={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                        vaultMode === 'release'
                          ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                          : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                      }`}
                    >
                      <input
                        type="radio"
                        name="vaultMode"
                        value="release"
                        checked={vaultMode === 'release'}
                        onchange={() => {
                          vaultMode = 'release';
                          vaultOperationId = generateOperationId();
                          errorMessage = null;
                        }}
                        class="sr-only"
                      />
                      <span>Release to spendable</span>
                    </label>

                    <label
                      class={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                        vaultMode === 'payout'
                          ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                          : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                      }`}
                    >
                      <input
                        type="radio"
                        name="vaultMode"
                        value="payout"
                        checked={vaultMode === 'payout'}
                        onchange={() => {
                          vaultMode = 'payout';
                          vaultOperationId = generateOperationId();
                          errorMessage = null;
                        }}
                        class="sr-only"
                      />
                      <span>Pay out cash</span>
                    </label>
                  </div>
                  <p class="text-xs text-ink-secondary">
                    {#if vaultMode === 'release'}
                      Moves money from {kid.name}'s Vault back into spendable. Total Balance stays
                      the same.
                    {:else}
                      Records real cash handed to {kid.name} from their Vault and lowers their Vault balance.
                    {/if}
                  </p>
                </fieldset>

                <div class="space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <label for="vault-action-amount" class="block text-sm font-medium text-ink">
                      Amount (USD)
                    </label>
                    <button
                      type="button"
                      onclick={() => {
                        vaultAmount = formatCentsForDollarInput(kid.vaultCents);
                        vaultOperationId = generateOperationId();
                      }}
                      class="inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-semibold text-accent-strong hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      Full Vault ({formatUsdCents(kid.vaultCents)})
                    </button>
                  </div>
                  <div class="relative">
                    <span
                      aria-hidden="true"
                      class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-semibold text-ink-muted"
                    >
                      $
                    </span>
                    <input
                      id="vault-action-amount"
                      name="amount"
                      type="text"
                      inputmode="decimal"
                      required
                      bind:value={vaultAmount}
                      oninput={() => {
                        vaultOperationId = generateOperationId();
                      }}
                      placeholder={formatCentsForDollarInput(kid.vaultCents)}
                      class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-3.5 pl-7 text-sm font-semibold text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                    />
                  </div>
                </div>

                <div class="space-y-1.5">
                  <label for="vault-action-note" class="block text-sm font-medium text-ink">
                    Note <span class="font-normal text-ink-muted">(optional)</span>
                  </label>
                  <input
                    id="vault-action-note"
                    name="note"
                    type="text"
                    maxlength={ADJUSTMENT_NOTE_MAX_LENGTH}
                    bind:value={vaultNote}
                    placeholder={vaultMode === 'release'
                      ? 'e.g. Vacation spending money'
                      : 'e.g. Cash handed over for bike'}
                    class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                  />
                </div>
              {/if}

              <div class="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Dialog.Close
                  type="button"
                  class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Cancel
                </Dialog.Close>

                {#if kid.vaultCents > 0}
                  <Button.Root
                    type="submit"
                    disabled={submitting}
                    class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-5 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {#if submitting}
                      Saving…
                    {:else if vaultMode === 'release'}
                      Release to spendable
                    {:else}
                      Pay out from Vault
                    {/if}
                  </Button.Root>
                {/if}
              </div>
            </form>
          </div>
        {/if}

        <!-- Panel 3: Manual Adjustment -->
        {#if activeTab === 'adjust'}
          <div id="money-panel-adjust" role="tabpanel" aria-labelledby="money-tab-adjust">
            <form
              method="POST"
              action="?/applyAdjustment"
              use:enhance={makeFormEnhancer('Could not record the manual adjustment.')}
              class="mt-4 space-y-4"
            >
              <input type="hidden" name="kidId" value={kid.id} />
              <input type="hidden" name="operationId" value={adjustmentOperationId} />

              <fieldset class="space-y-2">
                <legend class="text-sm font-medium text-ink">Adjustment type</legend>
                <div class="grid grid-cols-2 gap-2">
                  <label
                    class={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                      adjustmentDirection === 'credit'
                        ? 'border-status-success bg-status-success-soft text-status-success ring-1 ring-status-success'
                        : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                    }`}
                  >
                    <input
                      type="radio"
                      name="direction"
                      value="credit"
                      checked={adjustmentDirection === 'credit'}
                      onchange={() => {
                        adjustmentDirection = 'credit';
                        adjustmentOperationId = generateOperationId();
                        errorMessage = null;
                      }}
                      class="sr-only"
                    />
                    <span>Credit (+)</span>
                  </label>

                  <label
                    class={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                      adjustmentDirection === 'debit'
                        ? 'border-status-danger bg-status-danger-soft text-status-danger ring-1 ring-status-danger'
                        : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                    }`}
                  >
                    <input
                      type="radio"
                      name="direction"
                      value="debit"
                      checked={adjustmentDirection === 'debit'}
                      onchange={() => {
                        adjustmentDirection = 'debit';
                        adjustmentOperationId = generateOperationId();
                        errorMessage = null;
                      }}
                      class="sr-only"
                    />
                    <span>Debit (−)</span>
                  </label>
                </div>
              </fieldset>

              <div class="space-y-1.5">
                <label for="adjustment-amount" class="block text-sm font-medium text-ink">
                  Amount (USD)
                </label>
                <div class="relative">
                  <span
                    aria-hidden="true"
                    class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-semibold text-ink-muted"
                  >
                    $
                  </span>
                  <input
                    id="adjustment-amount"
                    name="amount"
                    type="text"
                    inputmode="decimal"
                    required
                    bind:value={adjustmentAmount}
                    oninput={() => {
                      adjustmentOperationId = generateOperationId();
                    }}
                    placeholder="2.00"
                    class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-3.5 pl-7 text-sm font-semibold text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                  />
                </div>
              </div>

              <div class="space-y-1.5">
                <label for="adjustment-note" class="block text-sm font-medium text-ink">
                  Reason / note <span class="text-status-danger">*</span>
                </label>
                <input
                  id="adjustment-note"
                  name="note"
                  type="text"
                  required
                  maxlength={ADJUSTMENT_NOTE_MAX_LENGTH}
                  bind:value={adjustmentNote}
                  placeholder="Required: why is spendable changing?"
                  class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                />
              </div>

              {#if adjustmentPreview}
                <p
                  class={`rounded-xl px-3.5 py-2.5 text-xs font-medium tabular-nums ${
                    adjustmentPreview.blockedByRule
                      ? 'border border-status-danger/30 bg-status-danger-soft text-status-danger'
                      : 'bg-surface-subtle text-ink-secondary'
                  }`}
                >
                  {#if adjustmentPreview.blockedByRule}
                    Allow negative balance is off for {kid.name}, so this debit would be refused.
                    Turn on Allow negative in the Rules tab to debit below $0.00.
                  {:else}
                    New spendable balance:
                    <span class="font-semibold text-ink">
                      {formatUsdCents(adjustmentPreview.nextSpendableCents)}
                    </span>
                  {/if}
                </p>
              {/if}

              <div class="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Dialog.Close
                  type="button"
                  class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Cancel
                </Dialog.Close>

                <Button.Root
                  type="submit"
                  disabled={submitting}
                  class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-5 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {#if submitting}
                    Recording…
                  {:else if adjustmentDirection === 'credit'}
                    Record credit
                  {:else}
                    Record debit
                  {/if}
                </Button.Root>
              </div>
            </form>
          </div>
        {/if}
      {/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
