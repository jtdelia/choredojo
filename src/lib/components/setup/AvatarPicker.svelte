<script lang="ts">
  import { RadioGroup } from 'bits-ui';
  import { defaultAvatarFromName, type AccentColorId } from '$lib/appearance';

  export interface AvatarPresetOption {
    readonly emoji: string;
    readonly label: string;
  }

  interface Props {
    value: string;
    name: string;
    color: AccentColorId;
    presets: readonly AvatarPresetOption[];
    label?: string;
    idPrefix: string;
  }

  let { value = $bindable(), name, color, presets, label = 'Avatar', idPrefix }: Props = $props();

  const initialGlyph = $derived(defaultAvatarFromName(name));
</script>

<fieldset class="space-y-2" data-accent={color}>
  <legend class="text-sm font-medium text-ink">{label}</legend>

  <RadioGroup.Root bind:value aria-label={label} class="grid grid-cols-4 gap-2 sm:grid-cols-5">
    <RadioGroup.Item
      id={`${idPrefix}-avatar-initial`}
      value=""
      aria-label={`Initial (${initialGlyph})`}
      class={`flex min-h-[52px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl border px-1.5 py-1.5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        value === ''
          ? 'border-accent bg-accent-soft/70 ring-1 ring-accent'
          : 'border-border bg-canvas hover:bg-surface-subtle'
      }`}
    >
      <span
        aria-hidden="true"
        class={`inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold ${
          value === '' ? 'bg-accent text-on-accent' : 'bg-surface-subtle text-ink'
        }`}
      >
        {initialGlyph}
      </span>
      <span class="text-[11px] font-medium text-ink-secondary">Initial</span>
    </RadioGroup.Item>

    {#each presets as preset (preset.emoji)}
      {@const selected = value === preset.emoji}
      <RadioGroup.Item
        id={`${idPrefix}-avatar-${preset.label.toLowerCase().replaceAll(/\s+/g, '-')}`}
        value={preset.emoji}
        aria-label={preset.label}
        class={`flex min-h-[52px] min-w-[44px] items-center justify-center rounded-xl border text-2xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          selected
            ? 'border-accent bg-accent-soft/70 ring-1 ring-accent'
            : 'border-border bg-canvas hover:bg-surface-subtle'
        }`}
      >
        <span aria-hidden="true">{preset.emoji}</span>
      </RadioGroup.Item>
    {/each}
  </RadioGroup.Root>
</fieldset>
