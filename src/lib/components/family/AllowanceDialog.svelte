<script lang="ts">
  import { enhance } from '$app/forms';
  import { Button, Dialog } from 'bits-ui';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { formatUsdCents } from '$lib/components/ui';
  import {
    ALLOWANCE_PRESET_CENTS,
    ALLOWANCE_WEEKDAY_OPTIONS,
    formatAllowanceCentsForInput,
    formatAllowanceSummary,
    parseAllowanceDollarInput,
    type ClientWeekday,
    type FamilyMemberView
  } from './family-helpers';

  interface Props {
    open: boolean;
    kid: FamilyMemberView | null;
    onSaved?: (message: string) => void;
  }

  let { open = $bindable(false), kid, onSaved }: Props = $props();

  let enabled = $state(false);
  let amount = $state('5.00');
  let payday = $state<string>('5');
  let submitting = $state(false);
  let errorMessage = $state<string | null>(null);

  const previewSummary = $derived.by(() => {
    if (!enabled) {
      return null;
    }
    const parsed = parseAllowanceDollarInput(amount);
    if (!parsed.ok) {
      return null;
    }
    const parsedDay = Number.parseInt(payday, 10);
    if (!Number.isInteger(parsedDay) || parsedDay < 0 || parsedDay > 6) {
      return null;
    }
    return formatAllowanceSummary({
      cents: parsed.cents,
      payday: parsedDay as ClientWeekday
    });
  });

  $effect(() => {
    if (!open || !kid) {
      submitting = false;
      errorMessage = null;
      return;
    }

    errorMessage = null;
    const isOn = kid.allowance.cents > 0 && kid.allowance.payday !== undefined;
    enabled = isOn;
    amount = isOn ? formatAllowanceCentsForInput(kid.allowance.cents) : '5.00';
    payday = isOn && kid.allowance.payday !== undefined ? String(kid.allowance.payday) : '5';
  });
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
                Allowance for {kid.name}
              </Dialog.Title>
              <Dialog.Description class="text-sm text-ink-secondary">
                Pays in full at local midnight on payday, or turn allowance off.
              </Dialog.Description>
            </div>
          </div>

          <Dialog.Close
            aria-label="Close allowance form"
            class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-sm font-semibold text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            ✕
          </Dialog.Close>
        </div>

        {#if errorMessage}
          <div
            role="alert"
            class="mt-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
          >
            {errorMessage}
          </div>
        {/if}

        <form
          method="POST"
          action="?/updateAllowance"
          use:enhance={() => {
            submitting = true;
            errorMessage = null;
            return async ({ result, update }) => {
              submitting = false;
              if (result.type === 'failure') {
                const data = result.data as { error?: string } | undefined;
                errorMessage = data?.error ?? 'Please check the allowance settings and try again.';
                return;
              }
              if (result.type === 'success') {
                const data = result.data as { message?: string } | undefined;
                open = false;
                await update();
                if (data?.message) {
                  onSaved?.(data.message);
                }
                return;
              }
              await update();
            };
          }}
          class="mt-5 space-y-4"
        >
          <input type="hidden" name="kidId" value={kid.id} />

          <fieldset class="space-y-2">
            <legend class="text-sm font-medium text-ink">Weekly allowance</legend>
            <div class="grid grid-cols-2 gap-2">
              <label
                class={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                  !enabled
                    ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                    : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                }`}
              >
                <input
                  type="radio"
                  name="enabled"
                  value="false"
                  checked={!enabled}
                  onchange={() => {
                    enabled = false;
                    errorMessage = null;
                  }}
                  class="sr-only"
                />
                <span>Off</span>
              </label>

              <label
                class={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                  enabled
                    ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                    : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                }`}
              >
                <input
                  type="radio"
                  name="enabled"
                  value="true"
                  checked={enabled}
                  onchange={() => {
                    enabled = true;
                    if (amount.trim().length === 0) {
                      amount = '5.00';
                    }
                    errorMessage = null;
                  }}
                  class="sr-only"
                />
                <span>On (weekly)</span>
              </label>
            </div>
          </fieldset>

          {#if enabled}
            <div class="space-y-2">
              <label for="allowance-amount" class="block text-sm font-medium text-ink">
                Weekly amount (USD)
              </label>
              <div class="relative">
                <span
                  aria-hidden="true"
                  class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-semibold text-ink-muted"
                >
                  $
                </span>
                <input
                  id="allowance-amount"
                  name="amount"
                  type="text"
                  inputmode="decimal"
                  required
                  bind:value={amount}
                  placeholder="5.00"
                  class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-3.5 pl-7 text-sm font-semibold text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                />
              </div>

              <div class="flex flex-wrap gap-1.5" role="group" aria-label="Quick allowance amounts">
                {#each ALLOWANCE_PRESET_CENTS as presetCents (presetCents)}
                  {@const presetStr = formatAllowanceCentsForInput(presetCents)}
                  <button
                    type="button"
                    onclick={() => {
                      amount = presetStr;
                    }}
                    class={`inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3 text-xs font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                      amount.trim() === presetStr
                        ? 'border-accent bg-accent-soft text-accent-strong'
                        : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                    }`}
                  >
                    {formatUsdCents(presetCents)}
                  </button>
                {/each}
              </div>
            </div>

            <div class="space-y-1.5">
              <label for="allowance-payday" class="block text-sm font-medium text-ink">
                Payday
              </label>
              <select
                id="allowance-payday"
                name="payday"
                required
                bind:value={payday}
                class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm font-medium text-ink focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
              >
                {#each ALLOWANCE_WEEKDAY_OPTIONS as option (option.day)}
                  <option value={String(option.day)}>{option.label}</option>
                {/each}
              </select>
            </div>

            {#if previewSummary}
              <p
                class="rounded-xl bg-surface-subtle px-3.5 py-2.5 text-xs font-medium text-ink-secondary tabular-nums"
              >
                {kid.name} will receive
                <span class="font-semibold text-ink">{previewSummary}</span>.
              </p>
            {/if}
          {:else}
            <p class="rounded-xl bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-secondary">
              Allowance is off. {kid.name} will not receive automatic weekly allowance payments.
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
              {submitting ? 'Saving…' : 'Save allowance'}
            </Button.Root>
          </div>
        </form>
      {/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
