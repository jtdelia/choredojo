<script lang="ts">
  import type { BeltProgressInfo } from '$lib/server/domain';
  import type { KidProgressBeltLadderStepView } from '$lib/server/family-service';
  import { beltBadgeTokens } from './home-helpers';
  import { formatDayCountLabel } from './progress-helpers';

  interface Props {
    perfectDays: number;
    beltProgress: BeltProgressInfo;
    beltLadder: readonly KidProgressBeltLadderStepView[];
  }

  let { perfectDays, beltProgress, beltLadder }: Props = $props();

  const currentBadge = $derived(beltBadgeTokens(beltProgress.belt));
  const progressText = $derived(
    beltProgress.nextBeltName !== null && beltProgress.nextBeltMinDays !== null
      ? `${perfectDays} / ${beltProgress.nextBeltMinDays} perfect days to ${beltProgress.nextBeltName} belt`
      : `${perfectDays} perfect days · Top belt reached!`
  );
</script>

<section
  aria-label="Belt ladder"
  data-testid="progress-belt-ladder"
  class="rounded-2xl border border-border bg-surface p-5 shadow-sm"
>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <div>
      <p class="text-xs font-semibold tracking-wide text-ink-muted uppercase">Belt ladder</p>
      <p
        class="mt-0.5 font-display text-lg font-extrabold text-ink tabular-nums"
        data-testid="progress-perfect-days"
      >
        {formatDayCountLabel(perfectDays)} perfect
      </p>
    </div>
    <span
      data-testid="progress-current-belt"
      class={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${currentBadge.pillClass}`}
    >
      <span aria-hidden="true" class={`h-2.5 w-2.5 rounded-full ${currentBadge.swatchClass}`}
      ></span>
      <span>{beltProgress.beltName} belt</span>
    </span>
  </div>

  <div class="mt-3.5 space-y-1.5">
    <div
      role="progressbar"
      aria-label="Progress toward next belt"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={beltProgress.progressPct}
      aria-valuetext={progressText}
      class="h-2.5 w-full overflow-hidden rounded-full bg-surface-subtle"
    >
      <div
        style:width={`${beltProgress.progressPct}%`}
        class="h-full rounded-full bg-accent transition-[width] duration-300 ease-out motion-reduce:transition-none"
      ></div>
    </div>
    <p class="text-xs font-medium text-ink-secondary">{progressText}</p>
  </div>

  <ol class="mt-4 space-y-2" aria-label="Belt ranks from White to Black">
    {#each beltLadder as step (step.id)}
      {@const tokens = beltBadgeTokens(step.id)}
      {@const remaining = Math.max(0, step.minPerfectDays - perfectDays)}
      <li
        data-testid={`belt-step-${step.id}`}
        aria-current={step.isCurrent ? 'step' : undefined}
        class={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${
          step.isCurrent
            ? 'border-accent/50 bg-accent-soft/45'
            : step.earned
              ? 'border-border bg-canvas'
              : 'border-border/70 bg-surface-subtle/40'
        }`}
      >
        <div class="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" class={`h-4 w-4 shrink-0 rounded-full ${tokens.swatchClass}`}
          ></span>
          <div class="min-w-0">
            <p class="truncate text-sm font-bold text-ink">
              {step.name} belt
            </p>
            <p class="text-xs text-ink-secondary tabular-nums">
              {step.minPerfectDays} perfect {step.minPerfectDays === 1 ? 'day' : 'days'}
            </p>
          </div>
        </div>

        <div class="shrink-0 text-right">
          {#if step.isCurrent}
            <span
              class="inline-flex rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-on-accent"
            >
              Current
            </span>
          {:else if step.earned}
            <span
              class="inline-flex rounded-full bg-status-success-soft px-2.5 py-0.5 text-xs font-bold text-status-success"
            >
              Earned
            </span>
          {:else}
            <span class="text-xs font-semibold text-ink-muted tabular-nums">
              {remaining} to go
            </span>
          {/if}
        </div>
      </li>
    {/each}
  </ol>
</section>
