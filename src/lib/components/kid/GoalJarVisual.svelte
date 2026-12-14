<script lang="ts">
  import { computeGoalJarProgress } from './goal-jar';

  type GoalJarSize = 'sm' | 'md';

  interface Props {
    name: string;
    balanceCents: number;
    targetCents: number;
    size?: GoalJarSize;
    class?: string;
  }

  let { name, balanceCents, targetCents, size = 'md', class: className = '' }: Props = $props();

  const progress = $derived(computeGoalJarProgress(balanceCents, targetCents));

  const sizeConfig = $derived.by(() => {
    switch (size) {
      case 'sm':
        return {
          wrapper: 'w-11',
          lid: 'h-1.5 w-6',
          neck: 'h-1.5 w-8',
          body: 'h-14'
        };
      case 'md':
        return {
          wrapper: 'w-14',
          lid: 'h-2 w-7',
          neck: 'h-2 w-10',
          body: 'h-[74px]'
        };
      default: {
        const exhaustiveCheck: never = size;
        return exhaustiveCheck;
      }
    }
  });
</script>

<div
  role="progressbar"
  data-testid="goal-jar-visual"
  data-fill-pct={progress.percent}
  data-reached={progress.reached ? 'true' : 'false'}
  aria-label={`Progress toward ${name}`}
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuenow={progress.percent}
  aria-valuetext={`${progress.percent}% saved toward ${name}`}
  class={`flex shrink-0 flex-col items-center select-none ${sizeConfig.wrapper} ${className}`}
>
  <span
    aria-hidden="true"
    class={`block rounded-t-md border border-b-0 border-border-strong bg-surface-subtle ${sizeConfig.lid}`}
  ></span>
  <span
    aria-hidden="true"
    class={`block rounded-sm border border-border-strong bg-surface ${sizeConfig.neck}`}
  ></span>
  <div
    aria-hidden="true"
    class={`relative -mt-px w-full overflow-hidden rounded-t-lg rounded-b-2xl border-2 bg-canvas ${
      progress.reached ? 'border-accent' : 'border-border-strong'
    } ${sizeConfig.body}`}
  >
    <div
      data-testid="goal-jar-fill"
      style:height={`${progress.fillPct}%`}
      class="goal-jar-fill absolute inset-x-0 bottom-0 bg-accent transition-[height] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
    >
      {#if progress.fillPct > 0}
        <span class="block h-1 w-full bg-white/30"></span>
      {/if}
    </div>

    <!-- Subtle glass highlight & fill graduation ticks -->
    <span
      class="pointer-events-none absolute top-1.5 bottom-2 left-1.5 w-1 rounded-full bg-white/30"
    ></span>
    <span class="pointer-events-none absolute right-1 bottom-1/4 h-px w-1.5 bg-border-strong/60"
    ></span>
    <span class="pointer-events-none absolute right-1 bottom-1/2 h-px w-2 bg-border-strong/60"
    ></span>
    <span class="pointer-events-none absolute right-1 bottom-3/4 h-px w-1.5 bg-border-strong/60"
    ></span>
  </div>
</div>
