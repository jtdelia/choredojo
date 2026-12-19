<script lang="ts">
  import ChoreIcon from '$lib/components/ui/ChoreIcon.svelte';
  import { formatUsdCents } from '$lib/components/ui/count-up';
  import { CURATED_ICONS } from '$lib/icons';
  import type { RequestKind } from '$lib/server/domain';
  import type { KidHomeRequestItemView } from '$lib/server/family-service';

  interface Props {
    requests: readonly KidHomeRequestItemView[];
    busyRequestIds: ReadonlySet<string>;
    onCancel: (requestId: string) => void;
  }

  let { requests, busyRequestIds, onCancel }: Props = $props();

  function assertNever(value: never): never {
    throw new Error(`Unexpected request kind: ${String(value)}`);
  }

  function requestKindLabel(kind: RequestKind): string {
    switch (kind) {
      case 'want':
        return 'Want to do it';
      case 'did':
        return 'Already did it';
      default:
        return assertNever(kind);
    }
  }
</script>

{#if requests.length > 0}
  <section aria-labelledby="kid-requests-heading" data-testid="waiting-on-parent" class="space-y-3">
    <div class="flex items-center justify-between gap-2">
      <h2 id="kid-requests-heading" class="text-lg font-bold tracking-tight text-ink">
        Waiting on a parent
      </h2>
      <span
        class="rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-bold text-ink-secondary tabular-nums"
      >
        {requests.length}
      </span>
    </div>

    <ul class="space-y-2.5">
      {#each requests as req (req.id)}
        {@const busy = busyRequestIds.has(req.id)}
        <li
          data-testid="kid-pending-request"
          data-request-id={req.id}
          class="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-3.5 shadow-sm"
        >
          <div class="flex min-w-0 flex-1 items-start gap-3">
            <span
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-strong"
            >
              <ChoreIcon icon={req.icon} options={CURATED_ICONS} size="md" />
            </span>

            <div class="min-w-0 flex-1">
              <p class="truncate text-base font-bold text-ink">{req.name}</p>
              <div class="mt-1 flex flex-wrap items-center gap-1.5">
                <span
                  class="inline-flex rounded-full bg-surface-subtle px-2 py-0.5 text-xs font-semibold text-ink-secondary"
                >
                  {requestKindLabel(req.kind)}
                </span>
                <span
                  class="inline-flex rounded-full bg-accent-soft px-2 py-0.5 text-xs font-bold text-accent-strong tabular-nums"
                >
                  {formatUsdCents(req.amountCents)}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onclick={() => onCancel(req.id)}
            aria-label={`Cancel request ${req.name}`}
            class="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-border-strong bg-surface-subtle px-3 py-2 text-sm font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
          >
            {busy ? '…' : 'Cancel'}
          </button>
        </li>
      {/each}
    </ul>
  </section>
{/if}
