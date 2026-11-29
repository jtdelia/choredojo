# ChoreDojo — product and technical spec (v0.2)

Status: draft for review. Nothing has been built yet.

- Vocabulary: [GLOSSARY.md](../GLOSSARY.md). Every capitalised domain term below means exactly what the glossary says.
- Decisions: [docs/adr/](adr/). These cover one family per installation, Firestore accessed only from the server, and Google sign-in for parents.
Items tagged **[call]** are builder decisions I made that you didn't explicitly discuss. Everything else was agreed in the design conversation.

## 1. Intent

ChoreDojo is an open-source (MIT), self-hosted chore and allowance app for one family. Parents set up chores, habits, allowance, and money rules. Kids check things off, earn dollars, save toward goals, climb belts, and ask to cash out. A parent approves anything that moves money. Money in the app is bookkeeping only; parents hand over real cash.

It is a mobile-first, installable web app. Each family deploys its own copy into its own Google Cloud project, on Cloud Run with request-based billing and Cloud Firestore, and it should cost close to nothing to run.
### Goals

- A parent can set the family up from a phone in under five minutes after deploying.
- The daily loop has no friction: a kid checks a chore, a parent approves it, and the kid sees their balance go up with a celebration.
- Every cent traces to a ledger entry that both kid and parent can see.
- A fridge tablet works as a family board.
- Running cost stays within the Google Cloud free tiers for a typical family.
- Anyone with a Google Cloud account can deploy it with `make deploy`, after a short one-time setup.

### Non-goals

- Multiple families per installation, sign-up, billing, a demo mode, a marketing site.
- Running anywhere other than Google Cloud.
- Real money movement, points currencies, reward stores.
- Native apps, offline writes, push notifications (v1).
- Languages other than US English; currencies other than USD.

### Anti-goals

- A balance a parent cannot reconcile.
- A kid being able to approve their own chores.
- A surprise cloud bill, for example from a connection held open all day.
- Third-party analytics or trackers.

## 2. People, devices, and access

**Members.** The family has **Parents** and **Kids**. Each member has a name, an accent colour, an avatar (an emoji, or the initial of their name), and a PIN of 4–8 digits. Kids also have an optional age.

**Parents sign in with Google** through Firebase Authentication. Only addresses on the `PARENT_EMAILS` allowlist, set at deploy time, are accepted, and each allowlisted address maps to one parent member. A co-parent is just a second allowlisted address.

**Devices.** One profile is active on a device at a time.

| Device | How it is set up | Who it shows | PIN needed |
| --- | --- | --- | --- |
| Parent's phone | The parent signs in with Google | That parent, and any kid | None for that parent. Switching back from a kid profile also needs none. |
| Family board | A parent signs in with Google, then marks the device as a family board | Every kid, plus parents on demand | Kids need their PIN. A parent needs theirs, and is locked out again after 5 minutes idle. |
| Kid device | A parent creates a 6-digit link code (valid 10 minutes, single use), optionally locked to one kid, and it is entered at `/join` | Kids only (or only the locked kid) | Switching between kids needs the target kid's PIN. |

**[call]** Marking a device as a family board or linking a kid device replaces the parent's Google session on that device, so it never keeps parent-level access.

**[call] PIN lockouts escalate per profile:** 5 wrong attempts lock the profile for 5 minutes, 10 for 1 hour, and 15 until a parent resets the PIN. Parents see failed attempts on the Family page.

**[call] Sessions** are our own: an opaque token in an HTTP-only cookie, stored hashed in Firestore, valid for 90 days and extended whenever it's used. Google sign-in is only used to create a parent session.

## 3. Features

### 3.1 First-run setup (`/setup`)

The first time an allowlisted parent signs in, before any family exists, setup asks for:

1. family name and time zone (full IANA list, defaulting to the browser's zone);
2. the parent's own display name, colour, avatar, and PIN;
3. kids (name, optional age, colour, avatar, PIN), with an option to add more later;
4. optionally, starter chores and habits picked from presets.

Setup can't be reached once the family exists.

### 3.2 Family settings (`/family`)

Parent only.

- **Members:** edit name, age, colour, avatar, and PIN. Add a kid. Archive a kid, which hides them and keeps their history. **[call]** An archived kid can also be **deleted permanently**, which removes every record about them.
- **Allowlisted parents:** read-only list. To change it, edit `PARENT_EMAILS` in `.env` and run `make deploy`.
- **Time zone.**
- **Devices:** create kid link codes, list devices with their type and last use, revoke a device, and mark the current device as a family board.
- **Belt ladder:** perfect days needed for each belt (see 3.8).
- **Data:** download the whole family's data as JSON.

### 3.3 Chores

A **Chore** earns its reward each time a completion of it is approved.

**Chore editor:**

| Field | Values |
| --- | --- |
| Kids | One or more |
| Mode (with 2 or more kids) | *Each does their own* (default) or *First to finish* |
| Name | Required, up to 60 characters |
| Icon | From the icon set (v1 starts with about 12, growing to about 40 in polish), or any emoji |
| Reward | Presets $0.25 / $0.50 / $0.75 / $1.00, or custom $0.01–$100 |
| Repeat | Every day, Weekdays, Weekends, Custom days (at least one), One time |
| Starts on / Ends on | Optional, repeating chores only |
| On this date | One-time chores only |
| Penalty if missed | Optional, one-time chores only |
| Enabled | On/off toggle in the chore list |

**Parent chore list** (`/manage/chores?kid=<id|all>`): grouped into Daily and Weekly, with add, edit, and enable controls. Edit buttons carry accessible names that include the chore, such as "Edit Brush teeth".

**A completion moves through these states (per kid, per local day):**

```text
due ──kid checks──▶ pending ──parent approves──▶ approved (ledger credit)
 ▲                    │  │
 └──kid undoes────────┘  └──parent sends back (+ optional reason)──▶ due, showing the reason
```

- **[call]** Which chores are due on a given day is computed from the schedule and the local day. A completion record is written only when a kid acts. Past days are frozen in day records (3.9), so editing a chore never rewrites history.
- The reward is copied onto the completion when the kid checks the chore, so later edits to the chore don't change it.
- **[call] First to finish:** once one kid checks the chore, the others see "Riley's on it" and can't check it. If that kid undoes it or it's sent back, it reopens for everyone. For the kids who didn't get it, the chore doesn't count as due that day.
- **[call]** Changing a chore's mode or kids takes effect from the next local day.
- **[call] Missed one-time chores:** at the end of the day, every assigned kid without a completion is charged the penalty. In First to finish mode, nobody is charged if anyone did it. A completion still pending at midnight counts as done. If a parent later sends back a completion from a past day, it can't be redone, so the penalty is charged then.
- Pending completions never expire.

### 3.4 Approvals (`/manage/approve?kid=<id|all>`)

- The approvals tab has a badge counting everything waiting: completions, cash-outs, and requests.
- **Completion:** *Approve $X*, or *Send back* with an optional reason.
- **Cash-out:** *Approve* or *Deny*. Approving shows how the amount splits between the kid and the Vault.
- **Request, "Already did it":** *Approve & pay*, with an editable amount, or *Reject*.
- **Request, "Want to do it":** *Add as chore* opens the chore editor prefilled, so the parent picks the schedule. Or *Reject*.
- **Approve all** applies to completions in the current filter only.
- **Swipe actions:** swipe right to approve, left to send back, deny, or reject. The buttons stay as a fallback. Every action shows an **undo** toast for 5 seconds instead of a confirmation dialog. **[call]** The action is committed when the toast closes, or straight away if the app is closed.
- Empty state: "All caught up".

### 3.5 Kid screens

Bottom navigation: **Home**, **Progress**, **Wallet**. Each kid's screens use their accent colour.

**Home** (`/home`), laid out as a grid of tiles that stacks into one column on phones:

- **Balance tile:** the balance, which counts up when it changes, today's earnings, and the Vault amount.
- **Today tile:** a progress ring (done out of due) and the streak.
- **Belt tile:** the current belt and progress toward the next.
- **Goal tile:** the goal closest to its target.
- **Habits list:** today's habits, each with a check.
- **Chores list:** today's chores. Swipe right or tap to complete, and undo is available. Each card shows its state: *Waiting for approval*, *Earned $X*, or the reason it was sent back.
- **Waiting on a parent:** the kid's pending requests, each with Cancel.
- A **Request** button opens a sheet with *Want to do it* or *Already did it*, a name, an icon, and a suggested amount.
- Empty state: "All done for today".

**Celebrations:** the next time a kid opens the app after an approval, a new badge, or a new belt, a sheet shows what happened, with confetti and the old and new balance. Each kid has a celebrations on/off setting, which they or a parent can change. Motion respects reduced-motion settings.

**Progress** (`/progress`): earnings this week with a 7-day chart, streak and best streak, perfect days and the belt ladder, the amount missed this week, and badges.

**Wallet** (`/wallet`): available, goals, the Vault, *Cash out*, *New goal*, goal cards with *Add money*, and the activity ledger.

### 3.6 Money

All amounts are whole cents in USD. Every change is a ledger entry. Each kid's money is in three places:

| Place | Comes in from | Goes out to |
| --- | --- | --- |
| Spendable | Chore rewards, approved requests, allowance, Vault release, parent credits | Cash-outs, deposits into goals, penalties, parent debits |
| Goal (one per goal) | The kid's *Add money* | A parent moving it to another goal or the Vault, or *Pay out goal* |
| Vault | The Vault share of each cash-out, and goal moves | A parent's *Release* (to spendable) or *Pay out* (cash handed to the kid) |

- **Balance** = spendable + all goals + Vault.
- **Available** = spendable − pending cash-outs.
- **Vault share:** a per-kid percentage (0–100 %, default 20 %), taken only when a cash-out is approved. A $5 cash-out at 20 % hands the kid $4 and puts $1 in the Vault. **[call]** The share is rounded down to the cent.
- **Minimum cash-out**, per kid.
- **Allow negative balance**, per kid. **[call]** When it's on, penalties and parent debits can take spendable below $0, and new earnings pay that off first. When it's off, penalties stop at $0 and a parent debit that would go below $0 is refused. Cash-outs and deposits into goals can never exceed available, whatever the setting.
- **Goals:** a name and a target. The kid can create, rename, and add money up to the target. Only a parent can move money out, lower the target below what's saved, or use **Pay out goal** (the kid bought the thing). That last action empties the goal and offers to archive it.
- **Parent adjustment:** a manual credit or debit with a required note, used for corrections.

### 3.7 Allowance and habits

- **Allowance:** a weekly amount and payday per kid (or Off). It always pays in full on payday, at the start of the local day.
- **Habits:** a family-wide pool seeded with 8 starters (make bed, tidy room, feed pet, homework or reading, set or clear table, put away laundry, take out trash, load or empty dishwasher). Parents can add or remove habits in the pool.
- Each kid has up to 6 habits, chosen in a picker. The picker can also turn a habit into a chore by opening the chore editor prefilled.
- Kids check habits daily, and the checks reset at local midnight. Parents see a week grid for each kid and can change checks for past days in the current week.
- Habits never move money. They count toward perfect days, which drive streaks and belts.

### 3.8 Perfect days, streaks, belts, badges

- A **perfect day** needs at least one item due, and every due chore and habit checked by the end of the local day. Approval can still be pending. Days with nothing due neither count nor break the streak.
- **Streak:** consecutive perfect days. The kid also keeps their best streak.
- **Belt:** set by the total number of perfect days and never lowered. The default ladder is White 0, Yellow 7, Orange 20, Green 40, Blue 70, Purple 100, Brown 150, Black 200. Parents can change it in settings. Lowering a threshold can promote a kid, and raising it never demotes anyone.
- **[call] Badges**, earned once and kept:

| Badge | Earned when |
| --- | --- |
| First dollar | Lifetime earnings reach $1 |
| 5-day streak | Streak reaches 5 |
| 7-day streak | Streak reaches 7 |
| Super saver | $10 or more held in goals at the same time |
| Early bird | A chore checked before 8:00 local time |
| All week | 7 perfect days in a Monday–Sunday week |

- When a parent changes a past habit day, that day's record, the streak, perfect days, and belt are recalculated. A badge already earned is never taken away.

### 3.9 Day rollover

**Cloud Scheduler** calls `POST /internal/tick` every hour, authenticated with an OIDC token for the scheduler's service account. As a safety net, the same catch-up also runs on the first request after midnight.

For each local day that has ended and hasn't been processed, oldest first, the catch-up:

1. writes a **day record** for each kid: every due chore and habit, its outcome (done, missed, or taken by a sibling), counts, whether it was a perfect day, and the amount missed;
2. charges missed one-time-chore penalties;
3. updates streaks, perfect days, belts, and badges, and queues celebrations;
4. pays allowance for kids whose payday is the new day.

Each step is recorded in a job-run record keyed by step and local day, so running the catch-up twice changes nothing.

A second scheduler job runs a **nightly Firestore export** at 03:00 local time to a Cloud Storage bucket. Exports older than 30 days are deleted automatically. This calls the Firestore export API directly, with no app code involved.

### 3.10 Family board (`/board`)

On a device marked as a family board, the home screen shows a column for each kid: their avatar, today's ring, chores and habits, and balance. Tapping a kid asks for their PIN and opens their Home screen. A parent button asks for a parent PIN and opens Approvals. The board returns to the board view after 2 minutes idle. It's designed for a landscape tablet and scrolls sideways on phones.

### 3.11 Live updates

There are no held-open connections, since request-based Cloud Run bills for every second a request is open. Each page reloads its data when the app regains focus. While it's visible, it checks the family document's revision number every 30 seconds and reloads only if it changed. Every write increments the revision.

## 4. UI direction

- **Per-kid colour and avatar.** A kid's screens take on their accent colour, so on a family board it's obvious whose profile is open.
- **Native-feeling motion:**
  - View Transitions between pages;
  - bottom sheets with drag-to-dismiss for every dialog on phones;
  - balances that count up;
  - spring animations on check-off;
  - a vibration on Android (iOS doesn't allow it on the web).
- **Swipe actions with undo** instead of confirmation dialogs.
- **Dark mode** that follows the system setting, built on design tokens from day one.
- **Polish phase:**
  - an icon set of about 40 (Lucide or Phosphor, both permissively licensed), plus emoji;
  - a rounded display face for kids' screens and big numbers, with a neutral face for parents' screens;
  - goals that fill like a jar.
- **Dojo theme, kept light:** belt colours and the belt tile carry it. Everything else stays clean and modern, not cartoonish.
- **Layout:** mobile-first. The kid app is at most 480 px wide on phones and lays its tiles out in a grid on tablets. The family board uses landscape. Tap targets are at least 44 px.
- **Accessibility:** WCAG 2.2 AA contrast, labelled controls, real radio groups, focus trapping in sheets, and swipe actions that always have button equivalents.
- **[call] Component base:** Bits UI (headless and accessible), with our own styling in Tailwind CSS v4.

## 5. Architecture

| Concern | Choice |
| --- | --- |
| App | SvelteKit 2 + Svelte 5 + TypeScript, `adapter-node`, one container |
| Hosting | Cloud Run in `us-west1`, request-based billing, minimum 0 instances, maximum 2 **[call]**, 512 MiB |
| Database | Cloud Firestore Native in `us-west1`, accessed only through the Admin SDK on the server. Security rules deny all client access (ADR 0002). |
| Parent sign-in | Firebase Authentication with the Google provider. The browser gets an ID token, the server verifies it against `PARENT_EMAILS`, and issues our own session (ADR 0003). |
| Scheduling | Cloud Scheduler: an hourly tick and a nightly export. Both fit in the 3 free jobs. |
| Backups | Firestore export to a Cloud Storage bucket with a 30-day lifecycle rule, plus the JSON download in the app |
| PWA | Manifest and service worker caching the app shell. Installable, no offline writes. |
| Tests | Vitest for domain logic; integration tests against the Firestore and Auth emulators; Playwright end-to-end at a 390×844 viewport against the emulators |
| Infrastructure | Idempotent `scripts/deploy.sh` (`make deploy`) driven by gitignored `.env` (`.env.example`), plus root `firestore.rules`. |
| Releases | GitHub Actions builds the container image on each version tag and publishes it to `ghcr.io`. Families deploy a released version; they don't build anything. |
| CI | GitHub Actions on every PR: lint (including `shellcheck scripts/deploy.sh`), typecheck, unit/emulator/e2e tests, and Docker build checks. No automatic deploy, since each family deploys their own. |

**[call] Code layout:**

```text
src/lib/server/domain/   pure logic, no I/O: schedule, ledger, rollover, streaks, belts, badges
src/lib/server/store/    the only module that touches Firestore
src/lib/server/auth/     sessions, Google token check, PINs, device links
src/lib/components/      UI
src/routes/              setup, join, (parent)/manage, family, (kid)/home, progress, wallet, board, internal/tick
scripts/deploy.sh        idempotent GCP deployment script driven by .env
firestore.rules          deny-all Firestore client security rules
```

### 5.1 Firestore layout [call]

One family per database, so there's no family ID anywhere.

```text
family/main            name, timezone, rev, beltLadder, lastRolledOverDate, createdAt
members/{id}           role, name, age?, color, avatar, email? (parents), pinHash,
                       pinFails, pinLockedUntil?, celebrationsOn, archivedAt?,
                       allowance {cents, payday?}, vaultPct, minCashoutCents, allowNegative,
                       habitIds[≤6], spendableCents, vaultCents,
                       streak {current, best}, perfectDays, belt, badges {key: earnedAt}
chores/{id}            name, icon, rewardCents, enabled, mode, kidIds[], repeat, days[],
                       startsOn?, endsOn?, onceOn?, penaltyCents?, archivedAt?
completions/{choreId}_{kidId|race}_{date}
                       choreId, kidId, date, mode, status, rewardCents, submittedAt,
                       decidedAt?, decidedBy?, reason?
requests/{id}          kidId, kind (want|did), name, icon, amountCents, status, decided…
cashouts/{id}          kidId, amountCents, vaultShareCents, status, decided…
goals/{id}             kidId, name, targetCents, balanceCents, archivedAt?
habits/{id}            name, icon, starter, archivedAt?
habitChecks/{kidId}_{habitId}_{date}   checkedAt, checkedBy
ledger/{idempotencyKey}
                       kidId, place (spendable|vault|goal), goalId?, amountCents (signed),
                       kind, refId?, note?, by?, at
days/{kidId}_{date}    items [{source, id, name, outcome}], due, done, perfect, missedCents
celebrations/{id}      kidId, kind, payload, seenAt?
sessions/{tokenHash}   kind (parent|board|kid), memberId?, lockedKidId?, activeMemberId?,
                       expiresAt, lastSeenAt
deviceLinks/{codeHash} lockedKidId?, expiresAt, usedAt?
jobRuns/{step}_{date}  ranAt
```

Money invariants:

- Every money action is a single Firestore transaction. It writes a ledger entry and updates the running totals on the member or goal document.
- The ledger document ID is the idempotency key, for example `completion_<id>` or `allowance_<kidId>_<date>`. Writes use `create()`, so a double tap or a retried tick can't pay twice.
- Ledger entries are never updated or deleted, except when a kid or the whole family is deleted permanently.
- A balance check recomputes every total from the ledger and compares. It runs in tests, and in the hourly tick, where a mismatch is logged as an error.
- Deterministic completion IDs enforce the "one per kid per day" rule, and "one per day" in First to finish mode, with no extra queries.

### 5.2 Cost envelope

These are estimates for 2 parents, 3 kids, and one family board, against the Google Cloud free tiers:

| Service | Estimated use | Free tier |
| --- | --- | --- |
| Cloud Run requests | ~60k/month | 2M/month |
| Firestore reads | ~5–10k/day (pages, 30-second revision checks, nightly export) | 50k/day |
| Firestore writes | ~300/day | 20k/day |
| Firestore storage | < 50 MB after years | 1 GiB |
| Cloud Scheduler | 2 jobs | 3 jobs per billing account |
| Cloud Storage (backups) | ~30 × a few MB | 5 GB-month (US regions) |
| Artifact Registry | ~1 image kept | 0.5 GB |

The expected bill is $0–1 a month. `make deploy` sets a $5 monthly budget alert when `BILLING_ACCOUNT_ID` is provided.

### 5.3 Deployment (`.env` + `make deploy`)

**One-time manual setup**, documented step by step in the README:

1. Create a Google Cloud project with billing enabled and authenticate with `gcloud auth login` and `npx firebase login`.
2. In Phase 1, set up the OAuth consent screen and create a web OAuth client for Google sign-in in the Google Cloud console.
3. Copy `.env.example` to `.env` (gitignored) and fill in:
   - `GCP_PROJECT_ID`;
   - `PARENT_EMAILS` (Phase 1);
   - OAuth client credentials (Phase 1);
   - optionally, `BILLING_ACCOUNT_ID` for the monthly USD budget alert;
   - `APP_VERSION`, the release to run.

**After that, `make deploy` (`scripts/deploy.sh`) idempotently creates or updates everything below** (and `make deploy-dry-run` validates `.env` and prints the exact commands without touching GCP):

| Step | Resources |
| --- | --- |
| APIs | Required APIs: Service Usage, Artifact Registry, Billing Budgets, Cloud Resource Manager, Firebase Rules, Firestore, IAM, Cloud Run (plus Identity Toolkit, Firebase, and Cloud Scheduler in later phases) |
| Firestore | Firestore Native `(default)` database in `GCP_REGION` (`us-west1`) with server-side `--delete-protection` (never destructive), plus deny-all client security rules from root `firestore.rules` deployed via `npx firebase deploy --only firestore:rules` |
| Auth (Phase 1) | Firebase on the project, a Firebase web app (its config is passed to Cloud Run), Identity Platform with the Google provider, and the authorised domains, which include the `run.app` URL |
| Registry | An Artifact Registry *remote* Docker repository (`${SERVICE_NAME}-ghcr`) proxying `https://ghcr.io` (Cloud Run can't pull from GHCR directly), with an active cleanup policy (`--no-dry-run`: keep 3 recent versions, delete cached images older than 30 days) |
| Cloud Run | Runtime service account (`${SERVICE_NAME}-runtime`) with `roles/datastore.user` only; the Cloud Run service running `ghcr.io/<owner>/choredojo:<APP_VERSION>` with `PARENT_EMAILS`, `TZ_DEFAULT`, and Firebase config as environment variables; startup probe on `/healthz`; public access, since the app handles its own sign-in |
| Scheduler & backups (Phase 4) | Scheduler service account; hourly tick job (OIDC to `/internal/tick`); nightly Firestore export job to a backup bucket in `GCP_REGION` with a 30-day lifecycle rule |
| Budget | Optional `$MONTHLY_BUDGET_USD` (default `$5`) monthly USD budget alert (50%/90%/100% current + 100% forecasted), only when `BILLING_ACCOUNT_ID` is set |

- **Updating** means bumping `APP_VERSION` in `.env` and running `make deploy`.
- **Developing:** `.env` also accepts an optional `IMAGE` override so a developer can deploy a custom build from their own Artifact Registry repository.
- A custom domain is an optional section in the README.
- **[call]** All deployment configuration and Phase 1 OAuth credentials live exclusively in gitignored `.env`, never committed to source control.

## 6. Security and privacy

- Data stays in the family's own Google Cloud project. There's no telemetry.
- Kid data: name, optional age, avatar, colour, and activity.
- Every route and form action checks the active member's role on the server. Kid sessions can't reach parent routes or actions.
- CSRF protection comes from SvelteKit's origin check and `SameSite=Lax` cookies.
- The scheduler's `/internal/*` endpoints accept only OIDC tokens from the scheduler service account.
- PIN entry and device link codes are rate limited. Link codes are stored hashed.
