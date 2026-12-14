# ChoreDojo

ChoreDojo is an open-source (MIT), self-hosted chore, habit, and allowance web app for one family. Parents set up chores, daily habits, weekly allowance, and money rules; kids check off chores, earn dollars, save toward fill-up goals, climb dojo belts, earn badges, and ask to cash out. Every cent is recorded in an immutable ledger, and parents approve anything that moves money.

ChoreDojo is mobile-first, installable as a PWA on phones and tablets (including a dedicated landscape **Family board** mode for a fridge or kitchen tablet), respects light/dark system themes and reduced-motion preferences, and contains zero third-party analytics or trackers.

Each family runs its own private installation on Google Cloud Run (request-based billing) and Cloud Firestore from a local gitignored `.env` file and `make deploy`. Typical family usage stays within the Google Cloud free tiers (**$0–$1/month**).

For full product and architecture details, see [docs/SPEC.md](docs/SPEC.md), [docs/PLAN.md](docs/PLAN.md), and [GLOSSARY.md](GLOSSARY.md).

## Screenshots

| Kid Home | Wallet & Goals | Progress & Belts | Parent Approvals |
| :---: | :---: | :---: | :---: |
| ![Kid Home screen showing Riley's balance, progress ring, belt, skateboard goal jar, and today's chores](docs/screenshots/kid-home.png) | ![Wallet screen showing Balance, Available, Vault share, Cash out button, and Goal jar](docs/screenshots/wallet.png) | ![Progress screen showing 7-day earnings chart, streak counters, and belt ladder](docs/screenshots/progress.png) | ![Parent Approvals screen showing pending chore completion, cash-out split preview, and kid requests](docs/screenshots/approvals.png) |

**Family board (landscape tablet view):**

![Family board showing live read-only columns for Riley and Sam side by side with progress rings, balances, habits, and chores](docs/screenshots/family-board.png)

## Self-hosting (one-time setup)

Families deploy pre-built release images from `ghcr.io/jtdelia/choredojo`—you do not need to build or maintain container images yourself.

### Prerequisites

- A Google Cloud account with an active billing account
- [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install)
- Node.js (LTS, `>=22.12.0`) and npm (used by `npx firebase` for Firebase setup, web SDK config, and `firestore.rules`)
- `curl`, `git`, and `make`

Clone the repository and install CLI dependencies:

```sh
git clone https://github.com/jtdelia/choredojo.git
cd choredojo
npm ci
```

### 1. Create a Google Cloud project with billing enabled

Sign in to `gcloud` and the Firebase CLI, then list your billing accounts to find your `ACCOUNT_ID` (`XXXXXX-XXXXXX-XXXXXX`):

```sh
gcloud auth login
npx firebase login
gcloud billing accounts list
```

Choose a globally unique Google Cloud project ID (6 to 30 lowercase letters, digits, or hyphens, starting with a letter and ending with a letter or digit). The commands below use `choredojo-family` as an example—replace it with your own project ID and billing account ID:

```sh
PROJECT_ID="choredojo-family"
BILLING_ACCOUNT="000000-000000-000000"

gcloud projects create "$PROJECT_ID" --name="ChoreDojo"
gcloud billing projects link "$PROJECT_ID" --billing-account="$BILLING_ACCOUNT"
gcloud config set project "$PROJECT_ID"
```

If you already created an empty project with billing enabled in the Google Cloud console, skip `gcloud projects create` and `gcloud billing projects link` and run `gcloud config set project "$PROJECT_ID"`.

> **Note on region:** `GCP_REGION` defaults to `us-west1`. Once `make deploy` creates the Firestore database, its location cannot be changed.

### 2. Configure Google sign-in (OAuth consent screen & Web client)

Parents sign in with their Google accounts through Firebase Authentication / Identity Platform, restricted on the server to the addresses in `PARENT_EMAILS`. Creating the OAuth consent screen and Web OAuth 2.0 client is a one-time manual step in the Google Cloud console.

#### 2a. Set up the OAuth consent screen

1. Open [Google Cloud Console → Google Auth Platform → Overview](https://console.cloud.google.com/auth/overview) and confirm your ChoreDojo project (`GCP_PROJECT_ID`) is selected in the top project switcher.
2. Click **Get started** (or open **Branding** and **Audience** if already started) and fill in:
   - **App name:** `ChoreDojo`
   - **User support email:** your Google account email
   - **Audience:** choose **External** for personal `@gmail.com` accounts (choose **Internal** only if every parent uses the same Google Workspace organization)
   - **Contact information:** your Google account email
3. Accept the policy and click **Create**.
4. Leave the publishing status in **Testing** (no Google app verification is needed for a single family, and Testing supports up to 100 test users). Open **Audience → Test users**, click **Add users**, and add every parent Google email address you will include in `PARENT_EMAILS`.

#### 2b. Create the Web OAuth 2.0 client

1. In Google Cloud Console, go to **Google Auth Platform → Clients** (or **APIs & Services → Credentials**) and click **Create client** (or **Create Credentials → OAuth client ID**).
2. Set **Application type** to **Web application** and **Name** to `ChoreDojo Web`.
3. Under **Authorized redirect URIs**, click **Add URI** and add:
   ```text
   https://<your-project-id>.firebaseapp.com/__/auth/handler
   ```
   Replace `<your-project-id>` with your `GCP_PROJECT_ID` (for example, `https://choredojo-family.firebaseapp.com/__/auth/handler`).
4. Click **Create**.
5. Copy the generated **Client ID** (ends with `.apps.googleusercontent.com`) and **Client secret**. Keep both strictly in your local gitignored `.env` file in step 3 below—never commit them to git.

> **Required right after your first `make deploy`:** Once step 4 prints your Cloud Run App URL (for example, `https://choredojo-xxxx.a.run.app`), return to **Google Auth Platform → Clients → ChoreDojo Web**, add `<your-app-url>/__/auth/handler` under **Authorized redirect URIs**, and click **Save**. This enables same-origin `/__/auth/handler` sign-in on Safari and iOS home-screen apps.

### 3. Create `.env`

Copy the example config file (`.env` is gitignored):

```sh
cp .env.example .env
```

Edit `.env` with your values (including `PARENT_EMAILS`, `GOOGLE_OAUTH_CLIENT_ID`, and `GOOGLE_OAUTH_CLIENT_SECRET` from step 2):

```dotenv
GCP_PROJECT_ID=choredojo-family
GCP_REGION=us-west1
SERVICE_NAME=choredojo
APP_VERSION=v1.0.0
PARENT_EMAILS=parent1@example.com,parent2@example.com
GOOGLE_OAUTH_CLIENT_ID=your-google-oauth-client-id.apps.googleusercontent.com
GOOGLE_OAUTH_CLIENT_SECRET=your-google-oauth-client-secret
TZ_DEFAULT=America/Los_Angeles

# Optional: creates a $5/month budget alert scoped to this project.
# Uses USD and requires a USD billing account.
BILLING_ACCOUNT_ID=000000-000000-000000
MONTHLY_BUDGET_USD=5
```

All variables supported by `.env.example` and `scripts/deploy.sh`:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GCP_PROJECT_ID` | Yes | — | Your Google Cloud project ID |
| `GCP_REGION` | No | `us-west1` | Region for Cloud Run, Firestore, Artifact Registry, Cloud Storage backups, and Cloud Scheduler (Firestore location cannot be changed after creation) |
| `SERVICE_NAME` | No | `choredojo` | Cloud Run service name and prefix for supporting resources |
| `APP_VERSION` | No | `v0.0.1` | Release tag to deploy from `ghcr.io` (ignored when `IMAGE` is set); set to the latest release such as `v1.0.0` |
| `IMAGE_REPOSITORY` | No | `jtdelia/choredojo` | OCI repository path under `ghcr.io`; override only if deploying releases from a fork |
| `IMAGE` | No | — | Full container image URI override (for example, a developer build in your own Artifact Registry) |
| `PARENT_EMAILS` | Recommended | — | Comma-separated allowlisted parent Google account email addresses; only listed addresses can sign in as parents |
| `GOOGLE_OAUTH_CLIENT_ID` | With secret | — | Web OAuth 2.0 client ID (`*.apps.googleusercontent.com`) from step 2; must be paired with `GOOGLE_OAUTH_CLIENT_SECRET` |
| `GOOGLE_OAUTH_CLIENT_SECRET` | With client ID | — | Web OAuth 2.0 client secret from step 2; kept strictly in gitignored `.env`, sent only to Identity Platform during `make deploy`, and never passed to Cloud Run or client bundles |
| `TZ_DEFAULT` | No | `UTC` | Default IANA time zone used before first-run setup and for Cloud Scheduler jobs (for example, `America/Los_Angeles`) |
| `BACKUP_BUCKET` | No | `<project>-<service>-backups` | Cloud Storage bucket name (without `gs://`) for nightly Firestore exports |
| `BACKUP_RETENTION_DAYS` | No | `30` | Days to retain nightly Firestore backup objects before automatic lifecycle deletion |
| `TICK_AUDIENCE` | No | `<service-url>/internal/tick` | Optional explicit `https://` OIDC audience for `POST /internal/tick` (omit to derive automatically from the Cloud Run URL) |
| `BILLING_ACCOUNT_ID` | No | — | Google Cloud billing account ID (`XXXXXX-XXXXXX-XXXXXX`); when set, creates an optional monthly budget alert in `USD` (requires a USD billing account) |
| `MONTHLY_BUDGET_USD` | No | `5` | Monthly budget alert threshold in whole `USD` (used when `BILLING_ACCOUNT_ID` is set; requires a USD billing account) |

### 4. Preview and deploy

Preview the exact commands without touching Google Cloud:

```sh
make deploy-dry-run
```

Then run the idempotent deployment script:

```sh
make deploy
```

On a fresh project, `scripts/deploy.sh` enables the required Google Cloud APIs and idempotently provisions or updates:

- A Cloud Firestore Native database (`(default)`) with server-side `--delete-protection` (never destructive)
- Firebase on the GCP project, deny-all client security rules from `firestore.rules`, and a Firebase web app (`${SERVICE_NAME}-web`) whose public SDK config (`PUBLIC_FIREBASE_API_KEY`, `PUBLIC_FIREBASE_AUTH_DOMAIN`, `PUBLIC_FIREBASE_PROJECT_ID`, `PUBLIC_FIREBASE_APP_ID`) is passed to Cloud Run
- An Artifact Registry Docker remote repository (`${SERVICE_NAME}-ghcr`) proxying `https://ghcr.io` (Cloud Run cannot pull from `ghcr.io` directly), with an active cleanup policy (`--no-dry-run`: keep 3 recent versions, delete cached images older than 30 days)
- Least-privilege service accounts: `${SERVICE_NAME}-runtime` (`roles/datastore.user`) for Cloud Run and `${SERVICE_NAME}-scheduler` (`roles/datastore.importExportAdmin` on the project and `roles/storage.objectAdmin` on the backup bucket) for Cloud Scheduler
- The Cloud Run service with request-based billing (0–2 instances, 512 MiB memory, 1 vCPU, startup probe on `/healthz`), public invoker access, public Firebase web SDK config env vars, and `SCHEDULER_SERVICE_ACCOUNT_EMAIL` for `/internal/tick` OIDC verification (`GOOGLE_OAUTH_CLIENT_SECRET` is never passed to Cloud Run)
- Identity Platform initialized with the Google sign-in provider and authorized domains including `localhost`, `<project-id>.firebaseapp.com`, `<project-id>.web.app`, and the deployed Cloud Run `run.app` hostname
- A Cloud Storage backup bucket (`gs://${BACKUP_BUCKET}`, defaulting to `${GCP_PROJECT_ID}-${SERVICE_NAME}-backups`) in `GCP_REGION` (`STANDARD` class, uniform bucket-level access, public access prevention) with a 30-day (`BACKUP_RETENTION_DAYS`) automatic object lifecycle deletion rule
- Two Cloud Scheduler jobs (2 of the 3 free jobs per billing account): `${SERVICE_NAME}-tick` (hourly OIDC-authenticated `POST /internal/tick` for day rollover, penalties, and allowance) and `${SERVICE_NAME}-backup` (nightly 03:00 `TZ_DEFAULT` direct Firestore export to `gs://${BACKUP_BUCKET}/nightly` with no app code involved)
- An optional monthly USD budget alert (50%, 90%, 100% current spend + 100% forecasted spend) scoped to the project when `BILLING_ACCOUNT_ID` is set

When deployment finishes, `make deploy` prints your `App URL`, `Health URL`, `Backup bucket`, `Scheduler` jobs, and `OAuth redirect URIs`.

1. Add `<your-app-url>/__/auth/handler` to your Web OAuth client's **Authorized redirect URIs** in Google Cloud Console (step 2b).
2. Verify the health endpoint returns `{"ok":true}`:
   ```sh
   curl -fsS "<your-app-url>/healthz"
   ```
3. Open `<your-app-url>` on your phone, sign in with an allowlisted parent Google account, and finish the 4-step first-run setup wizard (family name, parent profile & PIN, kids, and starter chores/habits).
4. Optional: install ChoreDojo to your home screen via **Share → Add to Home Screen** (iOS Safari) or **Add to Home screen / Install app** (Android Chrome). To link a kid phone or mark a fridge tablet as a Family board, open the **Family** tab inside the app.

Running `make deploy` again is always safe and idempotent.

## Upgrading to a new release

To upgrade your deployment to a newer ChoreDojo release:

1. Check the [GitHub Releases](https://github.com/jtdelia/choredojo/releases) page for the new tag (for example, `v1.0.1`).
2. Bump `APP_VERSION` in your local `.env`:
   ```dotenv
   APP_VERSION=v1.0.1
   ```
3. Run:
   ```sh
   make deploy
   ```

Cloud Run rolls out the new container revision cleanly with zero data loss (Firestore delete protection remains enabled, and all existing chores, ledger history, devices, and scheduler jobs stay intact).

To add or remove a co-parent later, update `PARENT_EMAILS` in `.env`, add or remove their email under **Google Auth Platform → Audience → Test users**, and run `make deploy`.

## Optional: using a custom domain

By default, ChoreDojo runs at its managed `https://<service>-<hash>.a.run.app` URL with automatic HTTPS. If you prefer your own domain (such as `chores.example.com`):

1. **Map your domain to Cloud Run** (in regions supporting Cloud Run domain mappings, including the default `us-west1`):
   ```sh
   gcloud beta run domain-mappings create \
     --service="choredojo" \
     --domain="chores.example.com" \
     --region="us-west1" \
     --project="choredojo-family"
   ```
   Cloud Run prints the DNS records (`CNAME` or `A`/`AAAA`) to add at your DNS provider. Wait for DNS propagation and Google-managed TLS certificate provisioning to finish (`gcloud beta run domain-mappings describe --domain="chores.example.com" --region="us-west1"`).
   *(If you deployed in a region without Cloud Run domain mappings, front the Cloud Run service with an External Application Load Balancer + serverless NEG instead; note that a Load Balancer adds ~$18/month outside the free tier.)*
2. **Add the custom domain to Firebase / Identity Platform authorized domains:**
   In [Firebase Console → Authentication → Settings → Authorized domains](https://console.firebase.google.com/), add `chores.example.com`. (Subsequent `make deploy` runs preserve any extra authorized domains you add.)
3. **Add the custom domain's OAuth redirect URI:**
   In **Google Cloud Console → Google Auth Platform → Clients → ChoreDojo Web → Authorized redirect URIs**, add:
   ```text
   https://chores.example.com/__/auth/handler
   ```
   and click **Save**.
4. **Cloud Scheduler `/internal/tick`:**
   No change is required—Cloud Scheduler continues calling your Cloud Run `run.app` URL directly with OIDC authentication. Only set `TICK_AUDIENCE` in `.env` if you explicitly repoint the scheduler job to your custom domain.

## Backups and restoring from a nightly Firestore backup

ChoreDojo backs up your data in two complementary ways:

- **Automatic nightly Firestore exports:** Cloud Scheduler job `${SERVICE_NAME}-backup` runs daily at 03:00 (`TZ_DEFAULT`) and exports the entire `(default)` Firestore database directly into `gs://${BACKUP_BUCKET}/nightly/<timestamp>/` (default bucket: `${GCP_PROJECT_ID}-${SERVICE_NAME}-backups`). Exports older than `BACKUP_RETENTION_DAYS` (default 30 days) are automatically deleted by the bucket lifecycle rule.
- **On-demand JSON export (in-app):** Parents can download a point-in-time JSON snapshot of all family records at any time from **Family → Download family data (JSON)**.

### Restoring from a nightly GCS backup

> **Important:** `gcloud firestore import` overwrites matching document IDs from the backup and restores deleted documents, but it does **not** automatically remove newer documents created *after* the backup timestamp. Take a quick safety export first before importing.

1. Set your project and backup bucket variables (matching `.env`):
   ```sh
   PROJECT_ID="choredojo-family"
   BACKUP_BUCKET="${PROJECT_ID}-choredojo-backups"
   ```
2. List available nightly backup folders (newest last):
   ```sh
   gcloud storage ls "gs://${BACKUP_BUCKET}/nightly/" --project="$PROJECT_ID"
   ```
   Pick the timestamped export folder you want to restore (for example, `gs://choredojo-family-choredojo-backups/nightly/2026-12-13T03:00:02_12345/`).
3. Verify the export contains a `.overall_export_metadata` file:
   ```sh
   BACKUP_PREFIX="gs://${BACKUP_BUCKET}/nightly/2026-12-13T03:00:02_12345"
   gcloud storage ls "${BACKUP_PREFIX}/" --project="$PROJECT_ID"
   ```
4. *(Recommended)* Save a manual pre-restore snapshot of the current database so you can roll back if needed:
   ```sh
   gcloud firestore export "gs://${BACKUP_BUCKET}/manual-pre-restore-$(date -u +%Y%m%dT%H%M%SZ)" \
     --database="(default)" \
     --project="$PROJECT_ID"
   ```
5. Import the chosen backup into Firestore:
   ```sh
   gcloud firestore import "$BACKUP_PREFIX" \
     --database="(default)" \
     --project="$PROJECT_ID"
   ```
6. Confirm the import operation completed cleanly:
   ```sh
   gcloud firestore operations list --database="(default)" --project="$PROJECT_ID" --limit=5
   ```
7. Open your ChoreDojo app (and check `<your-app-url>/healthz`) to verify family settings, chores, kid balances, and ledger entries. Existing browser sessions may ask parents to sign in again if their session token was created after the restored snapshot.

*(If you ever need a completely clean slate restore with zero post-backup documents, export first, temporarily clear only the affected collections using `npx firebase firestore:delete --project "$PROJECT_ID" --recursive --shallow` or the Firestore console while keeping database delete protection enabled, and then run step 5.)*

## Realistic monthly cost expectations

ChoreDojo is designed so a typical family (2 parents, 3 kids, and 1 Family board) stays inside the Google Cloud always-free tiers, resulting in **$0–$1/month**:

| Service | Typical family usage | Google Cloud free tier | Expected cost |
| --- | --- | --- | --- |
| Cloud Run (request-based, 0–2 instances, 512 MiB) | ~60k requests/month | 2M requests, 180k vCPU-sec, 360k GiB-sec/month | $0 |
| Cloud Firestore reads | ~5k–10k reads/day (pages, 30s revision polling while visible, nightly export) | 50k reads/day | $0 |
| Cloud Firestore writes | ~300 writes/day | 20k writes/day | $0 |
| Cloud Firestore storage | < 50 MB even after years | 1 GiB | $0 |
| Cloud Scheduler | 2 jobs (hourly tick + nightly backup) | 3 jobs per billing account | $0 |
| Cloud Storage (backups) | ~30 nightly exports × a few MB (30-day lifecycle) | 5 GB-month (`us-west1` / US regional) | $0–$0.05 |
| Artifact Registry (GHCR remote cache) | ~1–3 images kept (30-day + keep-3 cleanup policy) | 0.5 GB storage/month | $0–$0.10 |
| Firebase Auth / Identity Platform | 2–4 parent accounts | 50k monthly active users | $0 |

**Cost guardrails built into `make deploy`:**

- Request-based Cloud Run billing with `--min-instances=0` and `--max-instances=2` (no idle container charges).
- No held-open WebSockets or SSE streams; live updates poll a single revision document every 30 seconds only while the tab is visible.
- Active Artifact Registry cleanup policy (`--no-dry-run`) and 30-day backup bucket lifecycle rule prevent unbounded storage growth.
- Optional **$5/month USD budget alert** (50%, 90%, 100% current + 100% forecasted spend) when `BILLING_ACCOUNT_ID` is configured in `.env`.

## Local development

### Prerequisites

- Node.js (LTS, `>=22.12.0`) and npm
- Java JDK (21 or newer) with `JAVA_HOME` set and `java` on your `PATH`, required by the Firebase Local Emulator Suite (Firestore and Auth emulators)

### Running locally

```sh
git clone https://github.com/jtdelia/choredojo.git
cd choredojo
npm install
npm run dev
```

`npm run dev` starts the local Firestore and Auth emulators (loading the deny-all client rules from `firestore.rules`, with the Emulator UI at `http://127.0.0.1:4000`) alongside the SvelteKit dev server.

### Development commands

| Command | What it does |
| --- | --- |
| `make lint` | Format check, ESLint, `svelte-check` type checks, and `shellcheck scripts/deploy.sh` |
| `make test` | Run Vitest unit tests and Firestore/Auth emulator integration tests |
| `make build` | Build the production Node server and client assets |
| `make check` | Run `lint`, `test`, and `build` |
| `npm run check:perf` | Verify the built Kid Home (`/home`) client JS bundle stays strictly under 100 KB gzipped |
| `make deploy-dry-run` | Validate `.env` and print GCP deployment commands without calling Google Cloud |
| `make deploy` | Idempotently deploy or update ChoreDojo in Google Cloud |
| `npm run test:unit` | Run fast Vitest unit tests without starting emulators |
| `npm run test:integration` | Run integration tests against fresh Firestore and Auth emulators |
| `npm run test:e2e` | Run Playwright E2E journeys, WCAG 2.2 AA axe accessibility scans across all core screens, Kid Home JS `< 100 KB` budget, and `< 2s` cold start check against fresh emulators |

Before running Playwright for the first time, install Chromium:

```sh
npx playwright install chromium
```

CI runs `make lint` (including `shellcheck scripts/deploy.sh`), `make test`, `npm run test:e2e`, `make build`, `npm run check:perf` (Kid Home client JS `< 100 KB`), a `linux/amd64` Docker image build check (`< 200 MB` uncompressed image, `/healthz` 503 + 200 smoke, and `< 2s` container cold start), workflow checks (`actionlint`), secret scanning (`gitleaks`), spell checking (`typos`), and EditorConfig checks on every pull request.

### Publishing releases

Pushing a version tag matching `v*` (for example, `v1.0.0`) runs [`.github/workflows/release.yml`](.github/workflows/release.yml), which builds the `linux/amd64` container image and pushes `ghcr.io/<owner>/choredojo:<tag>` (plus `:latest` for non-prerelease tags).

**First-release one-time step:** GHCR creates new container packages as **Private** by default even when the repository is public. After pushing the first tag, open the `choredojo` package in GitHub Packages → **Package settings** → **Change visibility** → **Public** so families and Artifact Registry remote repositories can pull releases anonymously.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
