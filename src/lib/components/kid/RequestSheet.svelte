<script lang="ts">
  import { RadioGroup } from 'bits-ui';
  import type { AccentColorId } from '$lib/appearance';
  import BottomSheet from '$lib/components/ui/BottomSheet.svelte';
  import IconPicker from '$lib/components/ui/IconPicker.svelte';
  import { formatUsdCents } from '$lib/components/ui/count-up';
  import { CURATED_ICONS, DEFAULT_CHORE_ICON } from '$lib/icons';
  import type { RequestKind } from '$lib/server/domain';
  import {
    REQUEST_AMOUNT_PRESET_CENTS,
    REQUEST_NAME_MAX_LENGTH,
    parseDollarAmountToCents
  } from './home-helpers';
  import { createKidRequest } from './kid-home-actions';

  interface Props {
    open: boolean;
    accent: AccentColorId;
    onCreated: () => Promise<void> | void;
  }

  let { open = $bindable(false), accent, onCreated }: Props = $props();

  let kind = $state<RequestKind>('want');
  let name = $state('');
  let icon = $state<string>(DEFAULT_CHORE_ICON);
  let amount = $state('0.50');
  let submitting = $state(false);
  let errorMessage = $state<string | null>(null);

  const KIND_OPTIONS = [
    {
      value: 'want' as const,
      title: 'Want to do it',
      detail: 'Ask to add a chore to your list'
    },
    {
      value: 'did' as const,
      title: 'Already did it',
      detail: 'Ask to get paid for work you finished'
    }
  ];

  function resetForm(): void {
    kind = 'want';
    name = '';
    icon = DEFAULT_CHORE_ICON;
    amount = '0.50';
    errorMessage = null;
    submitting = false;
  }

  function handleKindChange(nextValue: string): void {
    if (nextValue === 'want' || nextValue === 'did') {
      kind = nextValue;
    }
  }

  function selectAmountPreset(cents: number): void {
    amount = (cents / 100).toFixed(2);
    errorMessage = null;
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (submitting) {
      return;
    }

    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      errorMessage = 'Enter a name for the chore.';
      return;
    }
    if (trimmedName.length > REQUEST_NAME_MAX_LENGTH) {
      errorMessage = `Chore name must be ${REQUEST_NAME_MAX_LENGTH} characters or fewer.`;
      return;
    }

    const parsedAmount = parseDollarAmountToCents(amount);
    if (!parsedAmount.ok) {
      errorMessage = parsedAmount.error;
      return;
    }

    errorMessage = null;
    submitting = true;
    const result = await createKidRequest({
      kind,
      name: trimmedName,
      icon,
      amountCents: parsedAmount.cents
    });
    submitting = false;

    if (!result.ok) {
      errorMessage = result.error;
      return;
    }

    open = false;
    resetForm();
    await onCreated();
  }
</script>

<BottomSheet
  bind:open
  title="Request a chore"
  description="Ask a parent to add a chore or pay for one you already finished."
  {accent}
  onClose={resetForm}
>
  <form
    id="kid-request-form"
    method="POST"
    action="?/createRequest"
    onsubmit={handleSubmit}
    class="space-y-4"
  >
    {#if errorMessage}
      <div
        role="alert"
        class="rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-2.5 text-sm font-medium text-status-danger"
      >
        {errorMessage}
      </div>
    {/if}

    <fieldset class="space-y-2">
      <legend class="text-sm font-medium text-ink">What kind of request?</legend>
      <input type="hidden" name="kind" value={kind} />
      <RadioGroup.Root
        value={kind}
        onValueChange={handleKindChange}
        aria-label="Request type"
        class="grid grid-cols-1 gap-2 sm:grid-cols-2"
      >
        {#each KIND_OPTIONS as option (option.value)}
          {@const selected = kind === option.value}
          <RadioGroup.Item
            id={`request-kind-${option.value}`}
            value={option.value}
            class={`flex min-h-[56px] w-full flex-col items-start justify-center rounded-xl border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              selected
                ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                : 'border-border bg-canvas text-ink hover:bg-surface-subtle'
            }`}
          >
            <span class="text-sm font-bold">{option.title}</span>
            <span class="mt-0.5 text-xs text-ink-secondary">{option.detail}</span>
          </RadioGroup.Item>
        {/each}
      </RadioGroup.Root>
    </fieldset>

    <div class="space-y-1.5">
      <label for="kid-request-name" class="block text-sm font-medium text-ink"> Chore name </label>
      <input
        id="kid-request-name"
        name="name"
        type="text"
        required
        maxlength={REQUEST_NAME_MAX_LENGTH}
        bind:value={name}
        placeholder="e.g., Wash the car"
        class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-base text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
      />
    </div>

    <IconPicker
      bind:value={icon}
      options={CURATED_ICONS}
      label="Icon"
      idPrefix="kid-request-icon"
      name="icon"
    />

    <div class="space-y-2">
      <label for="kid-request-amount" class="block text-sm font-medium text-ink">
        Suggested amount ($0.01–$100)
      </label>
      <div class="flex flex-wrap gap-2" role="group" aria-label="Amount presets">
        {#each REQUEST_AMOUNT_PRESET_CENTS as presetCents (presetCents)}
          {@const presetDollars = (presetCents / 100).toFixed(2)}
          {@const selected = amount.trim() === presetDollars}
          <button
            type="button"
            onclick={() => selectAmountPreset(presetCents)}
            aria-pressed={selected}
            class={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border px-3 text-sm font-bold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              selected
                ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                : 'border-border bg-canvas text-ink hover:bg-surface-subtle'
            }`}
          >
            {formatUsdCents(presetCents)}
          </button>
        {/each}
      </div>

      <div class="relative">
        <span
          aria-hidden="true"
          class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-base font-bold text-ink-muted"
        >
          $
        </span>
        <input
          id="kid-request-amount"
          name="amount"
          type="text"
          inputmode="decimal"
          required
          bind:value={amount}
          placeholder="0.50"
          class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-3.5 pl-8 text-base font-semibold text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
        />
      </div>
    </div>
  </form>

  {#snippet footer()}
    <button
      type="submit"
      form="kid-request-form"
      disabled={submitting}
      class="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-accent px-5 py-3 text-base font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
    >
      {submitting ? 'Sending…' : 'Send request'}
    </button>
  {/snippet}
</BottomSheet>
