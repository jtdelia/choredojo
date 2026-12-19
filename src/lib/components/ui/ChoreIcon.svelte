<script lang="ts">
  import {
    DEFAULT_CHORE_ICONS,
    resolveChoreIcon,
    type ChoreIconOption,
    type ResolvedChoreIcon
  } from './icons';

  type ChoreIconSize = 'sm' | 'md' | 'lg';

  interface Props {
    icon: string;
    options?: readonly ChoreIconOption[];
    size?: ChoreIconSize;
    label?: string;
    class?: string;
  }

  let {
    icon,
    options = DEFAULT_CHORE_ICONS,
    size = 'md',
    label,
    class: className = ''
  }: Props = $props();

  const resolved = $derived(resolveChoreIcon(icon, options));

  const wrapperSizeClass = $derived.by(() => {
    switch (size) {
      case 'sm':
        return 'h-5 w-5 text-base';
      case 'md':
        return 'h-6 w-6 text-xl';
      case 'lg':
        return 'h-8 w-8 text-2xl';
      default: {
        const exhaustiveCheck: never = size;
        return exhaustiveCheck;
      }
    }
  });

  function describeResolved(item: ResolvedChoreIcon): string {
    switch (item.kind) {
      case 'svg':
        return item.option.label;
      case 'emoji':
        return item.value;
      default: {
        const exhaustiveCheck: never = item;
        return exhaustiveCheck;
      }
    }
  }

  const accessibleLabel = $derived(label ?? undefined);
  const fallbackTitle = $derived(describeResolved(resolved));
</script>

<span
  role={accessibleLabel ? 'img' : undefined}
  aria-label={accessibleLabel}
  aria-hidden={accessibleLabel ? undefined : 'true'}
  title={accessibleLabel ? fallbackTitle : undefined}
  class={`inline-flex shrink-0 items-center justify-center leading-none select-none ${wrapperSizeClass} ${className}`}
>
  {#if resolved.kind === 'svg'}
    <svg
      viewBox={resolved.option.viewBox ?? '0 0 24 24'}
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="h-full w-full"
      aria-hidden="true"
    >
      {#each resolved.option.paths as path, idx (idx)}
        <path d={path} />
      {/each}
    </svg>
  {:else}
    <span aria-hidden="true">{resolved.value}</span>
  {/if}
</span>
