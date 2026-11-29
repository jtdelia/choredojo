# ChoreDojo — build plan (v0.2)

This plan builds [SPEC.md](SPEC.md) in seven phases. Each phase ends deployed to a real Cloud Run service with `make deploy`, and usable on a phone. A detailed task-level plan is written at the start of each phase.

The order follows the core loop: getting in, then chore → approval → balance, then the wallet, then everything that makes it stick.

## Phase 0 — Foundations and a deployed "hello"

- Repo with an MIT licence and a README skeleton. SvelteKit 2 + Svelte 5 + TypeScript, Tailwind v4 with light and dark design tokens, Bits UI, ESLint and Prettier, Vitest, and Playwright.
- Firestore and Auth emulators wired up for development and tests (`npm run dev` starts them).
- The `store/` module boundary and the `domain/` helpers for cents and local days (time-zone and DST-safe), with unit tests.
- Dockerfile and a `/healthz` endpoint that reads `family/main`.
- First version of `.env.example`, root `firestore.rules`, and idempotent `scripts/deploy.sh` (`make deploy` / `make deploy-dry-run`): APIs, delete-protected Firestore in `us-west1`, deny-all rules, the Artifact Registry remote repository that proxies GHCR with active cleanup policy, the runtime service account, the Cloud Run service, and the optional monthly budget alert.
- GitHub Actions: lint (including `shellcheck scripts/deploy.sh`), typecheck, unit tests, emulator tests, and Docker build checks on PRs. On version tags, build the image and publish it to GHCR.
- README setup steps for `.env` and `make deploy`.

**Done when** tagging `v0.0.1` publishes an image, and `make deploy` against a fresh Google Cloud project outputs a `run.app` URL that serves a page reading Firestore. Running `make deploy` a second time succeeds idempotently.

## Phase 1 — Sign-in, setup, members, and devices

Spec sections 2, 3.1, and 3.2.

- Firebase Google sign-in with the allowlist check and our own sessions. Extend `scripts/deploy.sh` and `.env.example` for Firebase, the web app, Identity Platform with the Google provider, and the authorised domains. The README covers the OAuth consent screen and creating the OAuth client.
- The first-run setup wizard.
- Family page: members (colour, avatar, PIN), archive and permanent delete, time zone, data download.
- Profile switching with PIN rules for each device type, and the escalating lockouts.
- Kid link codes and `/join`, kid devices locked to one kid, marking a family board, and the device list with revoke.
- App shell: parent navigation, kid bottom navigation, per-kid accent colours, and the revision check behind live updates.

**Done when** a parent deploys, signs in with Google on a phone, finishes setup with two kids, links a second device as a kid device, and can't reach any parent screen from it.

## Phase 2 — The core loop

Spec sections 3.3, 3.4, 3.5 (Home and Celebrations), and the spendable part of 3.6.

- Chore editor (as bottom sheets) with every repeat option, date bounds, both modes, icons, and rewards.
- Parent chore list.
- `domain/schedule`: "due on a local day", with thorough tests covering custom days, bounds, one-time chores, DST, and First to finish.
- Kid Home tiles, chore check and undo with swipe, and the states shown on each card.
- Approvals: approve, send back with a reason, Approve all, swipe with an undo toast, and the count badge.
- Ledger transactions with idempotent IDs, the balance tile with count-up, and the ledger balance check.
- Kid requests, Add as chore, and Approve & pay.
- Celebrations sheet with confetti and the per-kid off switch.

**Done when** the Playwright test "parent adds a chore → kid swipes it done → parent swipes to approve → kid sees the new balance and a celebration" passes, and the same flow works by hand on two real phones against the deployed app.

## Phase 3 — Wallet, goals, Vault, and cash-out

Spec section 3.6.

- Wallet screen and the activity ledger.
- Goals: create, rename, change target, and add money. Parents can move money between goals or to the Vault, use Pay out goal, and archive.
- Cash-out request with a preview of the Vault share; parent approve and deny.
- Vault settings: percentage, release, and pay out.
- Minimum cash-out, allow negative, and parent adjustments.
- A randomised test that any sequence of money actions keeps every total equal to its ledger sum and respects the rules about going below zero.

**Done when** this reference wallet state can be reproduced and reconciles exactly: a $9.25 balance, $4.00 in goals, $1.00 in the Vault, a $4.00 pending cash-out, and $0.25 available.

## Phase 4 — Habits, allowance, and day rollover

Spec sections 3.7 and 3.9.

- Habit pool with the 8 starters, the per-kid picker (at most 6), and "turn into chore".
- Kid habit checks, and the parent's week grid with edits to past days.
- Allowance settings.
- `domain/rollover` and `/internal/tick`: day records, penalties, allowance, job-run idempotency, catch-up on first request, and OIDC verification.
- Extend `scripts/deploy.sh` for the scheduler service account, the hourly tick job, the nightly export job, and the backup bucket with its lifecycle rule.
- Fake-clock tests covering several days, a time-zone change, DST, a missed hour, and a tick that runs twice.

**Done when** a test that fast-forwards two weeks pays allowance exactly once per payday and charges each missed penalty once. On the deployed app, the tick runs hourly and a backup appears in the bucket the next morning.

## Phase 5 — Progress, belts, and the family board

Spec sections 3.8, 3.10, and Progress in 3.5.

- Perfect days, streaks, belts (with the adjustable ladder), and badges in `domain/`, including recalculation after past habit days are edited.
- Progress screen and the belt tile.
- Celebrations for belts and badges.
- Family board view, kid and parent PIN entry from the board, and the idle return.

**Done when** a seeded history covering 30 days gives the expected streak, belt, and badges from a hand-checked fixture, and the board works on a real tablet.

## Phase 6 — Polish and v1.0 release

- Icon set of about 40, display typefaces, goals that fill like a jar, and a motion pass (View Transitions, springs, reduced motion).
- PWA: manifest, icons, the app-shell service worker, and iOS home-screen meta tags.
- An accessibility pass using axe in Playwright, plus a manual run-through with VoiceOver on iOS.
- Performance budget: under 100 KB of JavaScript on kid Home, and a cold start under 2 seconds.
- README: what it is, screenshots, one-time setup, `make deploy`, updating by bumping `APP_VERSION`, the optional custom domain, restoring from backup, and cost expectations.
- Tag v1.0.0.

**Done when** someone who has never seen the repo can deploy it from the README alone, and our family has used it for a week without hitting a bug that touches money.

## Later

- Push notifications on a scheduler ("chore waiting for approval", "chores are ready").
- A reliable custom-domain path.
- Offline check-off with sync.
- Chore photos as proof.
- Translations.

## Risks to watch

- **Google sign-in inside an installed iOS app.** Popup and redirect sign-in are known to break in standalone PWAs and with Safari's tracking prevention when the auth domain differs from the app's. Plan: serve Firebase's `/__/auth/*` helper from our own domain through a reverse proxy in the app, which is Firebase's documented fix. Prove this on a real iPhone in Phase 1, before anything else depends on it. The fallback is to sign in through Safari before installing to the home screen, which works because our session cookie is our own.
- **Firestore transaction rules.** All reads must come before writes, and transactions retry on contention. Keep money transactions small, and test them against the emulator, not mocks.
- **Date logic.** All local-day code lives in one `domain/` module, with tests. Route code never creates dates directly.
- **Read budget creep.** Count Firestore reads per page in tests, and keep revision checks to one document.
- **Firebase Auth OAuth client setup.** The Google sign-in OAuth client has to be created in the Google Cloud console, so the README has to make that one console step foolproof. Turning on Identity Platform also upgrades the project from plain Firebase Auth; check that its free tier still covers a family (it should, many times over). Test the whole flow on a brand-new project in Phase 1.
- **Fresh-project ordering.** Newly enabled APIs and newly created service accounts take a while to propagate, so a first `make deploy` can hit eventual consistency on a brand-new project. Keep explicit ordering and short waits where needed, so one `make deploy` works on a new project.
