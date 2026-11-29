<script lang="ts">
  interface Props {
    celebrationsOn: boolean;
    busy: boolean;
    onToggle: (nextEnabled: boolean) => void;
  }

  let { celebrationsOn, busy, onToggle }: Props = $props();
</script>

<section
  aria-label="Celebrations setting"
  class="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-sm"
>
  <div class="min-w-0">
    <p class="text-sm font-bold text-ink">Celebrations</p>
    <p class="text-xs text-ink-secondary">
      {celebrationsOn
        ? 'Confetti sheets show when work is approved.'
        : 'Celebration sheets are off.'}
    </p>
  </div>

  <button
    type="button"
    role="switch"
    aria-checked={celebrationsOn}
    aria-label="Celebrations"
    disabled={busy}
    onclick={() => onToggle(!celebrationsOn)}
    class="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-2 rounded-xl px-1.5 py-2 text-xs font-bold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
  >
    <span class="text-xs font-semibold text-ink-secondary">{celebrationsOn ? 'On' : 'Off'}</span>
    <span
      aria-hidden="true"
      class={`relative inline-flex h-7 w-12 items-center rounded-full border transition-colors duration-200 motion-reduce:transition-none ${
        celebrationsOn ? 'border-accent bg-accent' : 'border-border-strong bg-surface-subtle'
      }`}
    >
      <span
        class={`inline-block h-5 w-5 rounded-full bg-surface shadow-sm transition-transform duration-200 motion-reduce:transition-none ${
          celebrationsOn ? 'translate-x-5.5' : 'translate-x-0.5'
        }`}
      ></span>
    </span>
  </button>
</section>
