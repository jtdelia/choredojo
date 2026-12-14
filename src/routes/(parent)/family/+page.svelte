<script lang="ts">
  import { enhance } from '$app/forms';
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import { Button, Separator } from 'bits-ui';
  import { SvelteMap } from 'svelte/reactivity';
  import AllowanceDialog from '$lib/components/family/AllowanceDialog.svelte';
  import DeleteArchivedKidDialog from '$lib/components/family/DeleteArchivedKidDialog.svelte';
  import {
    BELT_META,
    describeDeviceSession,
    formatAllowanceSummary,
    formatMoneyRulesSummary,
    formatPinStatus,
    formatTimestampInTimezone,
    type FamilyGoalView,
    type FamilyMemberView
  } from '$lib/components/family/family-helpers';
  import GoalsManageDialog from '$lib/components/family/GoalsManageDialog.svelte';
  import MemberFormDialog from '$lib/components/family/MemberFormDialog.svelte';
  import MoneyRulesDialog from '$lib/components/family/MoneyRulesDialog.svelte';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { formatUsdCents } from '$lib/components/ui';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  let memberDialogOpen = $state(false);
  let memberDialogMode = $state<'add' | 'edit'>('add');
  let editingMember = $state<FamilyMemberView | null>(null);

  let deleteDialogOpen = $state(false);
  let deletingKid = $state<FamilyMemberView | null>(null);

  let allowanceDialogOpen = $state(false);
  let allowanceKid = $state<FamilyMemberView | null>(null);

  let moneyDialogOpen = $state(false);
  let moneyKidId = $state<string | null>(null);

  let goalsDialogOpen = $state(false);
  let goalsKidId = $state<string | null>(null);

  let bannerMessage = $state<string | null>(null);
  let bannerTone = $state<'success' | 'danger'>('success');

  let selectedTimezone = $derived(data.family.timezone);
  let timezoneFilter = $state('');
  let timezoneBusy = $state(false);

  let beltValues = $derived.by(() => {
    const next: Record<string, string> = {};
    for (const step of data.beltLadder) {
      next[step.id] = String(step.minPerfectDays);
    }
    return next;
  });
  let beltBusy = $state(false);

  let linkKidId = $state('');
  let linkBusy = $state(false);
  let generatedLink = $state<{
    code: string;
    expiresAt: string;
    lockedKidId: string | null;
  } | null>(null);
  let copiedCode = $state(false);

  let boardLabel = $state('');
  let boardBusy = $state(false);
  let busySessionId = $state<string | null>(null);
  let archivingKidId = $state<string | null>(null);
  let togglingCelebrationsMemberId = $state<string | null>(null);

  const activeKids = $derived(data.activeMembers.filter((member) => member.role === 'kid'));
  const moneyKid = $derived(
    moneyKidId ? (activeKids.find((kid) => kid.id === moneyKidId) ?? null) : null
  );
  const goalsKid = $derived(
    goalsKidId ? (activeKids.find((kid) => kid.id === goalsKidId) ?? null) : null
  );
  const activeGoalsByKidId = $derived.by(() => {
    const map = new SvelteMap<string, FamilyGoalView[]>();
    for (const goal of data.activeGoals) {
      const list = map.get(goal.kidId);
      if (list) {
        list.push(goal);
      } else {
        map.set(goal.kidId, [goal]);
      }
    }
    return map;
  });
  const selectedKidGoals = $derived(goalsKid ? (activeGoalsByKidId.get(goalsKid.id) ?? []) : []);

  const membersById = $derived.by(() => {
    const map = new SvelteMap<string, { name: string; role: 'parent' | 'kid' }>();
    for (const member of data.activeMembers) {
      map.set(member.id, { name: member.name, role: member.role });
    }
    for (const member of data.archivedMembers) {
      map.set(member.id, { name: member.name, role: member.role });
    }
    return map;
  });

  const filteredTimezones = $derived.by(() => {
    const query = timezoneFilter.trim().toLowerCase();
    if (query.length === 0) {
      return data.timezones;
    }
    const matches = data.timezones.filter((tz) => tz.toLowerCase().includes(query));
    if (selectedTimezone && !matches.includes(selectedTimezone)) {
      return [selectedTimezone, ...matches];
    }
    return matches;
  });

  $effect(() => {
    if (!form) {
      return;
    }
    if (
      'success' in form &&
      form.success &&
      'message' in form &&
      typeof form.message === 'string'
    ) {
      bannerTone = 'success';
      bannerMessage = form.message;
    } else if ('error' in form && typeof form.error === 'string') {
      bannerTone = 'danger';
      bannerMessage = form.error;
    }
    if (
      form.action === 'createLinkCode' &&
      'success' in form &&
      form.success &&
      'linkCode' in form &&
      form.linkCode
    ) {
      generatedLink = form.linkCode;
      copiedCode = false;
    }
  });

  function openAddKid(): void {
    memberDialogMode = 'add';
    editingMember = null;
    memberDialogOpen = true;
  }

  function openEditMember(member: FamilyMemberView): void {
    memberDialogMode = 'edit';
    editingMember = member;
    memberDialogOpen = true;
  }

  function openDeleteArchivedKid(kid: FamilyMemberView): void {
    deletingKid = kid;
    deleteDialogOpen = true;
  }

  function openEditAllowance(kid: FamilyMemberView): void {
    allowanceKid = kid;
    allowanceDialogOpen = true;
  }

  function openMoneyRules(kid: FamilyMemberView): void {
    moneyKidId = kid.id;
    moneyDialogOpen = true;
  }

  function openGoalsManage(kid: FamilyMemberView): void {
    goalsKidId = kid.id;
    goalsDialogOpen = true;
  }

  function showSuccessBanner(message: string): void {
    bannerTone = 'success';
    bannerMessage = message;
  }

  async function copyLinkCode(code: string): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      copiedCode = true;
    } catch {
      copiedCode = false;
    }
  }

  function assertNever(value: never): never {
    throw new Error(`Unexpected variant: ${String(value)}`);
  }

  function badgeClassForTone(tone: 'neutral' | 'warning' | 'danger'): string {
    switch (tone) {
      case 'danger':
        return 'bg-status-danger-soft text-status-danger';
      case 'warning':
        return 'bg-status-warning-soft text-status-warning';
      case 'neutral':
        return 'bg-surface-subtle text-ink-secondary';
      default:
        return assertNever(tone);
    }
  }
</script>

<svelte:head>
  <title>Family settings · ChoreDojo</title>
</svelte:head>

<div class="space-y-6">
  <header class="space-y-1">
    <h1 class="text-2xl font-bold tracking-tight text-ink">Family settings</h1>
    <p class="text-sm text-ink-secondary">
      Manage members, linked devices, time zone, belt ladder, and family data for
      <span class="font-semibold text-ink">{data.family.name}</span>.
    </p>
  </header>

  {#if bannerMessage}
    <div
      role={bannerTone === 'danger' ? 'alert' : 'status'}
      class={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
        bannerTone === 'danger'
          ? 'border-status-danger/30 bg-status-danger-soft text-status-danger'
          : 'border-status-success/30 bg-status-success-soft text-status-success'
      }`}
    >
      <span>{bannerMessage}</span>
      <button
        type="button"
        onclick={() => {
          bannerMessage = null;
        }}
        aria-label="Dismiss notice"
        class="-my-1 -mr-1 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-xs font-bold hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        ✕
      </button>
    </div>
  {/if}

  <!-- Members -->
  <section
    aria-labelledby="family-members-heading"
    class="rounded-2xl border border-border bg-surface p-5 shadow-sm"
  >
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 id="family-members-heading" class="text-lg font-bold text-ink">Members</h2>
        <p class="mt-0.5 text-sm text-ink-secondary">
          Edit profiles, configure weekly allowances, reset locked PINs, or add and archive kids.
        </p>
      </div>

      <Button.Root
        type="button"
        onclick={openAddKid}
        class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Add kid
      </Button.Root>
    </div>

    <ul class="mt-4 divide-y divide-border" aria-label="Active family members">
      {#each data.activeMembers as member (member.id)}
        {@const pinStatus = formatPinStatus(member)}
        <li
          class="flex flex-col gap-3 py-4 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between"
        >
          <div class="flex min-w-0 items-start gap-3">
            <MemberAvatar avatar={member.avatar} color={member.color} size="md" solid />
            <div class="min-w-0 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="truncate text-base font-bold text-ink">{member.name}</span>
                <span
                  class="rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-ink-secondary"
                >
                  {#if member.role === 'parent'}
                    Parent
                  {:else if member.age !== undefined}
                    Kid · Age {member.age}
                  {:else}
                    Kid
                  {/if}
                </span>
              </div>

              {#if member.email}
                <p class="truncate text-xs text-ink-muted">{member.email}</p>
              {/if}

              <div class="flex flex-wrap items-center gap-1.5">
                <p
                  class={`inline-flex max-w-full rounded-lg px-2.5 py-1 text-xs font-medium ${badgeClassForTone(pinStatus.tone)}`}
                >
                  {pinStatus.label}
                </p>

                {#if member.role === 'kid'}
                  {@const allowanceLabel = formatAllowanceSummary(member.allowance)}
                  <p
                    data-testid={`member-allowance-${member.id}`}
                    class={`inline-flex max-w-full items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium tabular-nums ${
                      member.allowance.cents > 0 && member.allowance.payday !== undefined
                        ? 'bg-accent-soft text-accent-strong'
                        : 'bg-surface-subtle text-ink-secondary'
                    }`}
                  >
                    <span>Allowance:</span>
                    <span class="font-semibold">{allowanceLabel}</span>
                  </p>

                  <p
                    data-testid={`member-balances-${member.id}`}
                    class={`inline-flex max-w-full items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium tabular-nums ${
                      member.spendableCents < 0
                        ? 'bg-status-danger-soft text-status-danger'
                        : 'bg-surface-subtle text-ink-secondary'
                    }`}
                  >
                    <span>
                      Spendable <strong class="font-semibold"
                        >{formatUsdCents(member.spendableCents)}</strong
                      >
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Vault <strong class="font-semibold"
                        >{formatUsdCents(member.vaultCents)}</strong
                      >
                    </span>
                  </p>

                  <p
                    data-testid={`member-money-rules-${member.id}`}
                    class="inline-flex max-w-full items-center rounded-lg bg-surface-subtle px-2.5 py-1 text-xs font-medium text-ink-secondary tabular-nums"
                  >
                    {formatMoneyRulesSummary(member)}
                  </p>

                  {@const kidGoals = activeGoalsByKidId.get(member.id) ?? []}
                  {#if kidGoals.length > 0}
                    {@const kidGoalsTotal = kidGoals.reduce((sum, g) => sum + g.balanceCents, 0)}
                    <p
                      data-testid={`member-goals-summary-${member.id}`}
                      class="inline-flex max-w-full items-center gap-1 rounded-lg bg-surface-subtle px-2.5 py-1 text-xs font-medium text-ink-secondary tabular-nums"
                    >
                      <span>{kidGoals.length} {kidGoals.length === 1 ? 'goal' : 'goals'}</span>
                      <span aria-hidden="true">·</span>
                      <strong class="font-semibold">{formatUsdCents(kidGoalsTotal)}</strong>
                    </p>
                  {/if}
                {/if}
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 sm:shrink-0">
            {#if member.role === 'kid'}
              <form
                method="POST"
                action="?/toggleCelebrations"
                use:enhance={() => {
                  togglingCelebrationsMemberId = member.id;
                  return async ({ update }) => {
                    togglingCelebrationsMemberId = null;
                    await update();
                  };
                }}
              >
                <input type="hidden" name="memberId" value={member.id} />
                <input
                  type="hidden"
                  name="enabled"
                  value={member.celebrationsOn ? 'false' : 'true'}
                />
                <button
                  type="submit"
                  role="switch"
                  aria-checked={member.celebrationsOn}
                  aria-label={`Celebrations for ${member.name}`}
                  disabled={togglingCelebrationsMemberId === member.id}
                  class="inline-flex min-h-[44px] min-w-[44px] items-center gap-2 rounded-xl border border-border-strong bg-surface px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                >
                  <span>Celebrations</span>
                  <span
                    aria-hidden="true"
                    class={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
                      member.celebrationsOn
                        ? 'border-accent bg-accent'
                        : 'border-border-strong bg-surface-subtle'
                    }`}
                  >
                    <span
                      class={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none ${
                        member.celebrationsOn ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    ></span>
                  </span>
                  <span class="text-xs font-medium text-ink-secondary">
                    {member.celebrationsOn ? 'On' : 'Off'}
                  </span>
                </button>
              </form>

              <button
                type="button"
                onclick={() => openEditAllowance(member)}
                aria-label={`Allowance for ${member.name}`}
                class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Allowance
              </button>

              <button
                type="button"
                onclick={() => openMoneyRules(member)}
                aria-label={`Money and Vault for ${member.name}`}
                class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Money &amp; Vault
              </button>

              <button
                type="button"
                onclick={() => openGoalsManage(member)}
                aria-label={`Goals for ${member.name}`}
                class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Goals
              </button>
            {/if}

            <button
              type="button"
              onclick={() => openEditMember(member)}
              aria-label={`Edit ${member.name}`}
              class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Edit
            </button>

            {#if member.role === 'kid'}
              <form
                method="POST"
                action="?/archiveKid"
                use:enhance={() => {
                  archivingKidId = member.id;
                  return async ({ update }) => {
                    archivingKidId = null;
                    await update();
                  };
                }}
              >
                <input type="hidden" name="kidId" value={member.id} />
                <button
                  type="submit"
                  disabled={archivingKidId === member.id}
                  aria-label={`Archive ${member.name}`}
                  class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface-subtle px-3.5 py-2 text-sm font-semibold text-ink-secondary transition-colors hover:bg-border hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                >
                  {archivingKidId === member.id ? 'Archiving…' : 'Archive'}
                </button>
              </form>
            {/if}
          </div>
        </li>
      {/each}
    </ul>

    {#if data.archivedMembers.length > 0}
      <Separator.Root class="my-5 h-px w-full bg-border" />

      <div class="space-y-3">
        <div>
          <h3 class="text-sm font-bold tracking-wide text-ink-secondary uppercase">
            Archived kids
          </h3>
          <p class="mt-0.5 text-xs text-ink-muted">
            Archived kids are hidden from daily screens while keeping their history. Permanent
            deletion removes every record about them.
          </p>
        </div>

        <ul class="divide-y divide-border" aria-label="Archived family members">
          {#each data.archivedMembers as kid (kid.id)}
            <li
              class="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div class="flex min-w-0 items-center gap-3">
                <MemberAvatar avatar={kid.avatar} color={kid.color} size="sm" />
                <div class="min-w-0">
                  <p class="truncate text-sm font-bold text-ink">{kid.name}</p>
                  <p class="text-xs text-ink-muted">
                    Archived
                    {#if kid.archivedAt}
                      · {formatTimestampInTimezone(kid.archivedAt, data.family.timezone)}
                    {/if}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onclick={() => openDeleteArchivedKid(kid)}
                aria-label={`Delete ${kid.name} permanently`}
                class="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-2 text-sm font-semibold text-status-danger transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Delete permanently
              </button>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </section>

  <!-- Allowlisted parents -->
  <section
    aria-labelledby="allowlisted-parents-heading"
    class="rounded-2xl border border-border bg-surface p-5 shadow-sm"
  >
    <h2 id="allowlisted-parents-heading" class="text-lg font-bold text-ink">Allowlisted parents</h2>
    <p class="mt-1 text-sm text-ink-secondary">
      Only these Google accounts can sign in as parents. To change this list, edit
      <code class="rounded bg-surface-subtle px-1.5 py-0.5 text-xs font-semibold text-ink"
        >PARENT_EMAILS</code
      >
      in
      <code class="rounded bg-surface-subtle px-1.5 py-0.5 text-xs font-semibold text-ink"
        >.env</code
      >
      and run
      <code class="rounded bg-surface-subtle px-1.5 py-0.5 text-xs font-semibold text-ink"
        >make deploy</code
      >.
    </p>

    {#if data.allowlistedParentEmails.length > 0}
      <ul class="mt-4 space-y-2" aria-label="Allowlisted parent emails">
        {#each data.allowlistedParentEmails as email (email)}
          <li
            class="rounded-xl border border-border bg-canvas px-3.5 py-2.5 font-mono text-sm break-all text-ink"
          >
            {email}
          </li>
        {/each}
      </ul>
    {:else}
      <p class="mt-3 text-sm text-ink-muted">No allowlisted parent emails are configured.</p>
    {/if}
  </section>

  <!-- Time zone -->
  <section
    aria-labelledby="timezone-heading"
    class="rounded-2xl border border-border bg-surface p-5 shadow-sm"
  >
    <h2 id="timezone-heading" class="text-lg font-bold text-ink">Time zone</h2>
    <p class="mt-1 text-sm text-ink-secondary">
      Chores, habits, streaks, and payday all roll over at midnight in the family's time zone.
    </p>

    <form
      method="POST"
      action="?/updateTimezone"
      use:enhance={() => {
        timezoneBusy = true;
        return async ({ update }) => {
          timezoneBusy = false;
          await update({ reset: false });
        };
      }}
      class="mt-4 space-y-3"
    >
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div class="space-y-1.5">
          <label for="timezone-filter" class="block text-sm font-medium text-ink">
            Filter time zones <span class="font-normal text-ink-muted">(optional)</span>
          </label>
          <input
            id="timezone-filter"
            type="search"
            bind:value={timezoneFilter}
            placeholder="Search e.g. America/Los_Angeles"
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
        </div>

        <div class="space-y-1.5">
          <label for="family-timezone" class="block text-sm font-medium text-ink">
            Family IANA time zone
          </label>
          <select
            id="family-timezone"
            name="timezone"
            bind:value={selectedTimezone}
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          >
            {#each filteredTimezones as tz (tz)}
              <option value={tz}>{tz}</option>
            {/each}
          </select>
        </div>
      </div>

      <div class="flex justify-end">
        <Button.Root
          type="submit"
          disabled={timezoneBusy}
          class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          {timezoneBusy ? 'Saving…' : 'Save time zone'}
        </Button.Root>
      </div>
    </form>
  </section>

  <!-- Devices -->
  <section
    aria-labelledby="devices-heading"
    class="space-y-5 rounded-2xl border border-border bg-surface p-5 shadow-sm"
  >
    <div>
      <h2 id="devices-heading" class="text-lg font-bold text-ink">Devices</h2>
      <p class="mt-0.5 text-sm text-ink-secondary">
        Link kid devices with a 6-digit code, manage active sessions, or turn this device into a
        Family board.
      </p>
    </div>

    <!-- Create kid link code -->
    <div class="rounded-xl border border-border bg-canvas p-4">
      <h3 class="text-sm font-bold text-ink">Link a kid device</h3>
      <p class="mt-1 text-xs text-ink-secondary">
        Create a single-use 6-digit code valid for 10 minutes, then enter it at
        <code class="rounded bg-surface-subtle px-1 py-0.5 font-semibold text-ink">/join</code>
        on the kid's device.
      </p>

      <form
        method="POST"
        action="?/createLinkCode"
        use:enhance={() => {
          linkBusy = true;
          return async ({ update }) => {
            linkBusy = false;
            await update({ reset: false });
          };
        }}
        class="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end"
      >
        <div class="min-w-0 flex-1 space-y-1.5">
          <label for="lock-kid-select" class="block text-sm font-medium text-ink">
            Lock to one kid
          </label>
          <select
            id="lock-kid-select"
            name="lockedKidId"
            bind:value={linkKidId}
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-sm text-ink focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          >
            <option value="">Any kid (choose with PIN)</option>
            {#each activeKids as kid (kid.id)}
              <option value={kid.id}>{kid.name} only</option>
            {/each}
          </select>
        </div>

        <Button.Root
          type="submit"
          disabled={linkBusy}
          class="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          {linkBusy ? 'Creating…' : 'Create link code'}
        </Button.Root>
      </form>

      {#if generatedLink}
        {@const lockedKidName = generatedLink.lockedKidId
          ? membersById.get(generatedLink.lockedKidId)?.name
          : null}
        <div class="mt-4 rounded-xl border border-accent/30 bg-accent-soft p-4" aria-live="polite">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p class="text-xs font-semibold tracking-wide text-accent-strong uppercase">
                6-digit kid link code
              </p>
              <p
                data-testid="generated-link-code"
                class="mt-1 font-mono text-3xl font-bold tracking-[0.25em] text-ink"
              >
                {generatedLink.code}
              </p>
            </div>

            <button
              type="button"
              onclick={() => copyLinkCode(generatedLink!.code)}
              class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-accent/40 bg-surface px-4 py-2 text-sm font-semibold text-accent-strong transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {copiedCode ? 'Copied' : 'Copy code'}
            </button>
          </div>

          <p class="mt-2 text-xs font-medium text-accent-strong">
            {#if lockedKidName}
              Locked to {lockedKidName}
            {:else}
              Unlocked (any kid profile)
            {/if}
            · Single use · Expires
            {formatTimestampInTimezone(generatedLink.expiresAt, data.family.timezone)}
          </p>
        </div>
      {/if}
    </div>

    <!-- Linked devices list -->
    <div class="space-y-2">
      <h3 class="text-sm font-bold tracking-wide text-ink-secondary uppercase">Linked devices</h3>

      {#if data.devices.length === 0}
        <p class="text-sm text-ink-muted">No active device sessions.</p>
      {:else}
        <ul class="divide-y divide-border" aria-label="Linked devices">
          {#each data.devices as device (device.id)}
            {@const desc = describeDeviceSession(device, membersById)}
            <li
              class="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between"
            >
              <div class="min-w-0 space-y-0.5">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-sm font-bold text-ink">{desc.title}</span>
                  {#if device.isCurrent}
                    <span
                      class="rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent-strong"
                    >
                      This device
                    </span>
                  {/if}
                </div>
                <p class="text-xs text-ink-secondary">{desc.subtitle}</p>
                <p class="text-xs text-ink-muted">
                  Last seen {formatTimestampInTimezone(device.lastSeenAt, data.family.timezone)}
                </p>
              </div>

              <form
                method="POST"
                action="?/revokeDevice"
                use:enhance={() => {
                  busySessionId = device.id;
                  return async ({ update }) => {
                    busySessionId = null;
                    await update();
                  };
                }}
              >
                <input type="hidden" name="sessionId" value={device.id} />
                <button
                  type="submit"
                  disabled={busySessionId === device.id}
                  aria-label={`Revoke ${desc.title}${device.isCurrent ? ' (this device)' : ''}`}
                  class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-2 text-sm font-semibold text-status-danger transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                >
                  {busySessionId === device.id ? 'Revoking…' : 'Revoke'}
                </button>
              </form>
            </li>
          {/each}
        </ul>
      {/if}
    </div>

    <Separator.Root class="h-px w-full bg-border" />

    <!-- Mark this device as a Family board -->
    <div class="rounded-xl border border-status-warning/30 bg-status-warning-soft/70 p-4">
      <h3 class="text-sm font-bold text-ink">Family board</h3>
      <p class="mt-1 text-sm leading-relaxed text-ink-secondary">
        Turn this device into a shared Family board (like a kitchen or fridge tablet). This
        <strong>replaces your parent Google session on this device</strong> with a Family board
        session and opens
        <code class="rounded bg-surface px-1 py-0.5 text-xs font-semibold text-ink">/board</code>.
        Opening parent settings on a Family board requires a parent PIN and locks again after 5
        minutes idle.
      </p>

      <form
        method="POST"
        action="?/markFamilyBoard"
        use:enhance={() => {
          boardBusy = true;
          return async ({ update }) => {
            boardBusy = false;
            await update();
          };
        }}
        class="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end"
      >
        <div class="min-w-0 flex-1 space-y-1.5">
          <label for="board-label-input" class="block text-sm font-medium text-ink">
            Board name <span class="font-normal text-ink-muted">(optional)</span>
          </label>
          <input
            id="board-label-input"
            name="label"
            type="text"
            maxlength={60}
            bind:value={boardLabel}
            placeholder="Kitchen tablet"
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
        </div>

        <Button.Root
          type="submit"
          disabled={boardBusy}
          class="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          {boardBusy ? 'Switching to board…' : 'Mark this device as a Family board'}
        </Button.Root>
      </form>
    </div>
  </section>

  <!-- Belt ladder -->
  <section
    aria-labelledby="belt-ladder-heading"
    class="rounded-2xl border border-border bg-surface p-5 shadow-sm"
  >
    <h2 id="belt-ladder-heading" class="text-lg font-bold text-ink">Belt ladder</h2>
    <p class="mt-1 text-sm text-ink-secondary">
      Set the total perfect days required for each belt. White starts at 0, and each belt must
      require more perfect days than the previous one. Lowering a threshold can promote a kid;
      raising it never demotes anyone.
    </p>

    <form
      method="POST"
      action="?/updateBeltLadder"
      use:enhance={() => {
        beltBusy = true;
        return async ({ update }) => {
          beltBusy = false;
          await update({ reset: false });
        };
      }}
      class="mt-4 space-y-4"
    >
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {#each BELT_META as belt (belt.id)}
          <div class="space-y-1.5 rounded-xl border border-border bg-canvas p-3">
            <label
              for={`belt-${belt.id}`}
              class="flex items-center gap-2 text-sm font-semibold text-ink"
            >
              <span
                class={`h-3.5 w-3.5 shrink-0 rounded-full ${belt.swatchClass}`}
                aria-hidden="true"
              ></span>
              <span>{belt.name}</span>
            </label>
            <input
              id={`belt-${belt.id}`}
              name={`belt_${belt.id}`}
              type="number"
              inputmode="numeric"
              min={0}
              step={1}
              required
              value={beltValues[belt.id] ?? ''}
              oninput={(event) => {
                beltValues = {
                  ...beltValues,
                  [belt.id]: event.currentTarget.value
                };
              }}
              aria-label={`${belt.name} belt perfect days`}
              class="min-h-[44px] w-full rounded-xl border border-border-strong bg-surface px-3 py-2 text-sm font-semibold text-ink focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
            />
          </div>
        {/each}
      </div>

      <div class="flex justify-end">
        <Button.Root
          type="submit"
          disabled={beltBusy}
          class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          {beltBusy ? 'Saving…' : 'Save belt ladder'}
        </Button.Root>
      </div>
    </form>
  </section>

  <!-- Data export -->
  <section
    aria-labelledby="data-export-heading"
    class="rounded-2xl border border-border bg-surface p-5 shadow-sm"
  >
    <h2 id="data-export-heading" class="text-lg font-bold text-ink">Data export</h2>
    <p class="mt-1 text-sm text-ink-secondary">
      Download a complete JSON backup of your family's members, chores, habits, ledger entries, and
      settings. Secret hashes (PINs, session tokens, and link codes) are never included.
    </p>

    <div class="mt-4">
      <a
        href={resolve('/family/export' as Pathname)}
        download="choredojo-family-export.json"
        data-sveltekit-reload
        class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface-subtle px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Download family data (JSON)
      </a>
    </div>
  </section>
</div>

<MemberFormDialog
  bind:open={memberDialogOpen}
  mode={memberDialogMode}
  member={editingMember}
  onSaved={showSuccessBanner}
/>

<DeleteArchivedKidDialog
  bind:open={deleteDialogOpen}
  kid={deletingKid}
  onDeleted={showSuccessBanner}
/>

<AllowanceDialog bind:open={allowanceDialogOpen} kid={allowanceKid} onSaved={showSuccessBanner} />

<MoneyRulesDialog bind:open={moneyDialogOpen} kid={moneyKid} onSaved={showSuccessBanner} />

<GoalsManageDialog
  bind:open={goalsDialogOpen}
  kid={goalsKid}
  goals={selectedKidGoals}
  onSaved={showSuccessBanner}
/>
