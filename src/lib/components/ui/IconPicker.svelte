<script lang="ts">
  import { RadioGroup } from 'bits-ui';
  import ChoreIcon from './ChoreIcon.svelte';
  import {
    DEFAULT_CHORE_ICONS,
    DEFAULT_QUICK_EMOJIS,
    resolveChoreIcon,
    type ChoreIconOption
  } from './icons';

  interface Props {
    value: string;
    options?: readonly ChoreIconOption[];
    quickEmojis?: readonly string[];
    label?: string;
    idPrefix?: string;
    name?: string;
  }

  let {
    value = $bindable(),
    options = DEFAULT_CHORE_ICONS,
    quickEmojis = DEFAULT_QUICK_EMOJIS,
    label = 'Icon',
    idPrefix = 'chore-icon',
    name
  }: Props = $props();

  const resolved = $derived(resolveChoreIcon(value, options));
  const selectedSvgId = $derived(resolved.kind === 'svg' ? resolved.option.id : '');
  const customEmojiValue = $derived(resolved.kind === 'svg' ? '' : value);
  const selectedSummary = $derived.by(() => {
    switch (resolved.kind) {
      case 'svg':
        return resolved.option.label;
      case 'emoji':
        return `Emoji ${resolved.value}`;
      default: {
        const exhaustiveCheck: never = resolved;
        return exhaustiveCheck;
      }
    }
  });

  function handleSvgChange(nextId: string): void {
    if (nextId.length > 0) {
      value = nextId;
    }
  }

  function handleCustomEmojiInput(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const trimmed = input.value.trim();
    if (trimmed.length > 0) {
      value = trimmed;
    } else if (options.length > 0) {
      value = options[0].id;
    } else {
      value = '';
    }
  }
</script>

<fieldset class="space-y-3">
  <div class="flex items-center justify-between gap-3">
    <legend class="text-sm font-medium text-ink">
      {label}
      <span class="ml-1 text-xs font-normal text-ink-muted tabular-nums">({options.length})</span>
    </legend>
    <span
      class="inline-flex items-center gap-2 rounded-full border border-border bg-surface-subtle px-2.5 py-1 text-xs font-semibold text-ink-secondary"
    >
      <ChoreIcon icon={value} {options} size="sm" class="text-accent" />
      <span class="max-w-[140px] truncate">{selectedSummary}</span>
    </span>
  </div>

  {#if name}
    <input type="hidden" {name} {value} />
  {/if}

  <div
    data-testid="icon-picker-grid-scroll"
    class="max-h-[248px] overflow-y-auto overscroll-contain rounded-xl border border-border bg-canvas/50 p-2"
  >
    <RadioGroup.Root
      value={selectedSvgId}
      onValueChange={handleSvgChange}
      aria-label={`${label} curated icons`}
      class="grid grid-cols-4 gap-2 sm:grid-cols-5"
    >
      {#each options as option (option.id)}
        {@const selected = selectedSvgId === option.id}
        <RadioGroup.Item
          id={`${idPrefix}-svg-${option.id}`}
          value={option.id}
          aria-label={option.label}
          title={option.label}
          class={`flex min-h-[52px] min-w-[44px] flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            selected
              ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
              : 'border-border bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink'
          }`}
        >
          <ChoreIcon icon={option.id} {options} size="md" />
          <span class="max-w-full truncate text-[10px] leading-tight font-medium">
            {option.label}
          </span>
        </RadioGroup.Item>
      {/each}
    </RadioGroup.Root>
  </div>

  <div class="space-y-2 rounded-xl border border-border bg-canvas/70 p-3">
    <div class="flex items-center justify-between gap-2">
      <label for={`${idPrefix}-custom-emoji`} class="text-xs font-semibold text-ink-secondary">
        Or pick or type any emoji
      </label>
      <input
        id={`${idPrefix}-custom-emoji`}
        type="text"
        maxlength={8}
        value={customEmojiValue}
        oninput={handleCustomEmojiInput}
        placeholder="🧹"
        aria-label="Custom emoji icon"
        class="min-h-[44px] w-24 rounded-xl border border-border-strong bg-surface px-3 py-1.5 text-center text-lg text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
      />
    </div>

    <div class="flex flex-wrap gap-1.5" role="group" aria-label="Quick emoji icons">
      {#each quickEmojis as emoji (emoji)}
        {@const selected = value.trim() === emoji}
        <button
          type="button"
          onclick={() => {
            value = emoji;
          }}
          aria-label={`Use ${emoji} icon`}
          aria-pressed={selected}
          class={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border text-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            selected
              ? 'border-accent bg-accent-soft ring-1 ring-accent'
              : 'border-border bg-surface hover:bg-surface-subtle'
          }`}
        >
          <span aria-hidden="true">{emoji}</span>
        </button>
      {/each}
    </div>
  </div>
</fieldset>
