<script lang="ts">
  import type { AccentColorId } from '$lib/appearance';

  interface Props {
    avatar: string;
    color: AccentColorId;
    size?: 'sm' | 'md' | 'lg';
    solid?: boolean;
  }

  let { avatar, color, size = 'md', solid = false }: Props = $props();

  const sizeClass = $derived(
    size === 'sm' ? 'h-9 w-9 text-base' : size === 'lg' ? 'h-14 w-14 text-2xl' : 'h-11 w-11 text-lg'
  );
</script>

<span
  data-accent={color}
  aria-hidden="true"
  class={`inline-flex shrink-0 items-center justify-center rounded-full font-bold select-none ${sizeClass} ${
    solid ? 'bg-accent text-on-accent' : 'bg-accent-soft text-accent-strong ring-1 ring-accent/25'
  }`}
>
  {avatar}
</span>
