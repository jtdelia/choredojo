<script lang="ts">
  import { RadioGroup } from 'bits-ui';
  import type { AccentColorDefinition, AccentColorId } from '$lib/appearance';

  interface Props {
    value: AccentColorId;
    colors: readonly AccentColorDefinition[];
    label?: string;
    idPrefix: string;
  }

  let { value = $bindable(), colors, label = 'Accent color', idPrefix }: Props = $props();
</script>

<fieldset class="space-y-2">
  <legend class="text-sm font-medium text-ink">{label}</legend>

  <RadioGroup.Root bind:value aria-label={label} class="grid grid-cols-4 gap-2">
    {#each colors as color (color.id)}
      {@const selected = value === color.id}
      <RadioGroup.Item
        id={`${idPrefix}-color-${color.id}`}
        value={color.id}
        data-accent={color.id}
        aria-label={color.label}
        class={`flex min-h-[56px] min-w-[44px] flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          selected
            ? 'border-accent bg-accent-soft/70 ring-1 ring-accent'
            : 'border-border bg-canvas hover:bg-surface-subtle'
        }`}
      >
        <span
          aria-hidden="true"
          class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-on-accent shadow-xs"
        >
          {#if selected}
            ✓
          {/if}
        </span>
        <span class="max-w-full truncate text-xs font-medium text-ink">{color.label}</span>
      </RadioGroup.Item>
    {/each}
  </RadioGroup.Root>
</fieldset>
