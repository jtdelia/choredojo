<script lang="ts">
  import { enhance } from '$app/forms';
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import { Button, Separator } from 'bits-ui';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  let codeInput = $state('');
  let submitting = $state(false);

  $effect(() => {
    if (form && typeof form.codeInput === 'string') {
      codeInput = form.codeInput;
    }
  });
</script>

<svelte:head>
  <title>Link kid device · ChoreDojo</title>
</svelte:head>

<main class="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col justify-center px-5 py-10">
  <section class="rounded-2xl border border-border bg-surface p-6 shadow-sm">
    <p
      class="inline-flex items-center rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold tracking-wide text-accent-strong"
    >
      Kid device
    </p>

    <h1 class="mt-4 text-3xl font-bold tracking-tight text-ink">Link a kid device</h1>

    <p class="mt-2 text-base leading-relaxed text-ink-secondary">
      Enter the 6-digit link code from Family settings on a parent's device.
    </p>

    {#if data.hasExistingSession}
      <div
        class="mt-4 rounded-xl border border-status-warning/30 bg-status-warning-soft px-3.5 py-3 text-sm text-status-warning"
      >
        Linking this device replaces the current session on this browser so it only shows kid
        profiles.
      </div>
    {/if}

    {#if form?.error}
      <div
        role="alert"
        class="mt-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
      >
        {form.error}
      </div>
    {/if}

    <form
      method="POST"
      use:enhance={() => {
        submitting = true;
        return async ({ update }) => {
          submitting = false;
          await update();
        };
      }}
      class="mt-6 space-y-4"
    >
      <div class="space-y-1.5">
        <label for="link-code" class="block text-sm font-medium text-ink">
          6-digit link code
        </label>
        <input
          id="link-code"
          name="code"
          type="text"
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength={9}
          required
          aria-invalid={form?.error ? 'true' : undefined}
          aria-describedby="link-code-hint"
          bind:value={codeInput}
          placeholder="000000"
          class="min-h-[52px] w-full rounded-xl border border-border-strong bg-canvas px-4 py-2 text-center font-mono text-2xl font-bold tracking-[0.3em] text-ink placeholder:tracking-[0.2em] placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
        />
        <p id="link-code-hint" class="text-xs text-ink-muted">
          Codes expire after 10 minutes and can only be used once.
        </p>
      </div>

      <Button.Root
        type="submit"
        disabled={submitting}
        class="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-base font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
      >
        {submitting ? 'Linking device…' : 'Link device'}
      </Button.Root>
    </form>

    <p class="mt-4 text-center text-xs text-ink-muted">
      This device will only ever show kid profiles and never keeps parent access.
    </p>

    <Separator.Root class="my-6 h-px w-full bg-border" />

    <div class="text-center">
      <a
        href={resolve('/login' as Pathname)}
        class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Parent sign-in
      </a>
    </div>
  </section>
</main>
