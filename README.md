# ChoreDojo

ChoreDojo is an open-source (MIT), self-hosted chore and allowance tracker for one family. Parents set up chores, habits, allowance, and money rules; kids check off chores, earn money, save toward goals, climb belts, and ask to cash out. Every balance change is recorded in an immutable ledger, and parents approve anything that moves money.

Each family runs its own installation on Google Cloud Run (request-based billing) and Cloud Firestore using a local `.env` file and `make deploy`. Typical family use stays within the Google Cloud free tiers (about $0–1/month).

For product and architecture details, see [docs/SPEC.md](docs/SPEC.md), [docs/PLAN.md](docs/PLAN.md), and [GLOSSARY.md](GLOSSARY.md).

## Self-hosting (one-time setup)

Families deploy published release images from `ghcr.io/jtdelia/choredojo`—you do not need to build the container image yourself.

### Prerequisites

- A Google Cloud account with an active billing account
- [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install)
- Node.js (LTS, `>=22.12.0`) and npm (used by `npx firebase` for Firebase project setup, web app config, and `firestore.rules`)
- `curl`, `git`, and `make`

Clone the repository and install CLI dependencies:

```sh
git clone https://github.com/jtdelia/choredojo.git
cd choredojo
npm ci
```

### 1. Create a Google Cloud project with billing enabled

Sign in to `gcloud` and Firebase CLI, and list your billing accounts to find the `ACCOUNT_ID` (`XXXXXX-XXXXXX-XXXXXX`):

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

### 2. Configure Google sign-in OAuth client

Parents sign in with their Google accounts through Firebase Authentication / Identity Platform, restricted to the emails you list in `PARENT_EMAILS`. Creating the Web OAuth 2.0 client is a one-time manual step in the Google Cloud console.

#### 2a. Set up the OAuth consent screen

1. Open [Google Cloud Console → Google Auth Platform → Overview](https://console.cloud.google.com/auth/overview) and make sure your ChoreDojo project (`GCP_PROJECT_ID`) is selected in the top project switcher.
2. Click **Get started** (or open **Branding** and **Audience** if you already started setup) and fill in:
   - **App name:** `ChoreDojo`
   - **User support email:** your Google account email
   - **Audience:** choose **External** for personal `@gmail.com` accounts (choose **Internal** only if every parent uses the same Google Workspace organization)
   - **Contact information:** your Google account email
3. Accept the policy and click **Create**.
4. Leave the publishing status in **Testing** (no Google app verification is needed for a single family, and Testing supports up to 100 test users). Open **Audience → Test users**, click **Add users**, and add every parent Google email address that you will include in `PARENT_EMAILS`.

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

> **After your first `make deploy` (required for same-origin `/__/auth/handler` on Safari / iOS home-screen apps):** Once step 4 prints your Cloud Run App URL (for example, `https://choredojo-xxxx.a.run.app`), return to **Google Auth Platform → Clients → ChoreDojo Web**, add `<your-app-url>/__/auth/handler` under **Authorized redirect URIs**, and click **Save**.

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
APP_VERSION=v0.0.1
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
| `APP_VERSION` | No | `v0.0.1` | Release tag to deploy from `ghcr.io` (ignored when `IMAGE` is set) |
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

On a fresh project, `scripts/deploy.sh` enables the required Google Cloud APIs (including Firebase, Identity Platform, Cloud Scheduler, and Cloud Storage) and idempotently provisions or updates:

- A Cloud Firestore Native database (`(default)`) with server-side `--delete-protection` (never destructive)
- Firebase enabled on the GCP project, deny-all client security rules from `firestore.rules`, and a Firebase web app (`${SERVICE_NAME}-web`) whose public SDK config (`PUBLIC_FIREBASE_API_KEY`, `PUBLIC_FIREBASE_AUTH_DOMAIN`, `PUBLIC_FIREBASE_PROJECT_ID`, `PUBLIC_FIREBASE_APP_ID`) is passed to Cloud Run
- An Artifact Registry Docker remote repository (`${SERVICE_NAME}-ghcr`) proxying `https://ghcr.io` (Cloud Run cannot pull from `ghcr.io` directly), with an active cleanup policy (`--no-dry-run`: keep 3 recent versions, delete cached images older than 30 days)
- Least-privilege service accounts: `${SERVICE_NAME}-runtime` (`roles/datastore.user`) for Cloud Run and `${SERVICE_NAME}-scheduler` (`roles/datastore.importExportAdmin` on the project and `roles/storage.objectAdmin` on the backup bucket) for Cloud Scheduler
- The Cloud Run service with request-based billing (0–2 instances, 512 MiB memory, 1 vCPU, startup probe on `/healthz`), public invoker access, public Firebase web SDK config env vars, and `SCHEDULER_SERVICE_ACCOUNT_EMAIL` for `/internal/tick` OIDC verification (`GOOGLE_OAUTH_CLIENT_SECRET` is never passed to Cloud Run)
- Identity Platform initialized with the Google sign-in provider (using `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` when configured) and authorized domains including `localhost`, `<project-id>.firebaseapp.com`, `<project-id>.web.app`, and the deployed Cloud Run `run.app` hostname
- A Cloud Storage backup bucket (`gs://${BACKUP_BUCKET}`, defaulting to `${GCP_PROJECT_ID}-${SERVICE_NAME}-backups`) in `GCP_REGION` (`STANDARD` class, uniform bucket-level access, public access prevention) with a 30-day (`BACKUP_RETENTION_DAYS`) object lifecycle deletion rule
- Two Cloud Scheduler jobs (2 of the 3 free jobs per billing account): `${SERVICE_NAME}-tick` (hourly OIDC-authenticated `POST /internal/tick` for day rollover) and `${SERVICE_NAME}-backup` (nightly 03:00 `TZ_DEFAULT` direct Firestore export to `gs://${BACKUP_BUCKET}/nightly` with no app code involved)
- An optional monthly USD budget alert (50%, 90%, 100% current spend + 100% forecasted spend) scoped to the project when `BILLING_ACCOUNT_ID` is set

When deployment finishes, `make deploy` prints the `run.app` URL, `/healthz` URL, and the OAuth redirect URIs (`https://<project-id>.firebaseapp.com/__/auth/handler` and `<your-app-url>/__/auth/handler`). Add `<your-app-url>/__/auth/handler` to your Web OAuth client's **Authorized redirect URIs** in Google Cloud Console (step 2b), then verify the health endpoint:

```sh
curl -fsS "<your-app-url>/healthz"
```

Running `make deploy` again is safe and idempotent.

### 5. Updating to a new release

To upgrade your deployment, bump `APP_VERSION` in `.env` (for example, `APP_VERSION=v0.0.2`) and run:

```sh
make deploy
```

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

`npm run dev` starts the local Firestore and Auth emulators (loading the deny-all client Firestore rules from `firestore.rules`, with the Emulator UI at `http://127.0.0.1:4000`) together with the SvelteKit dev server.

### Development commands

| Command | What it does |
| --- | --- |
| `make lint` | Format, ESLint, type checks, and `shellcheck scripts/deploy.sh` |
| `make test` | Run Vitest unit tests and Firestore/Auth emulator integration tests |
| `make build` | Build the production Node bundle |
| `make check` | Run all of the above (`lint`, `test`, and `build`) |
| `make deploy-dry-run` | Validate `.env` and print deployment commands without calling GCP |
| `make deploy` | Idempotently deploy or update ChoreDojo in Google Cloud |
| `npm run test:unit` | Run fast Vitest unit tests without starting emulators |
| `npm run test:integration` | Run integration tests against fresh Firestore and Auth emulators |
| `npm run test:e2e` | Run Playwright end-to-end tests at a mobile 390×844 viewport against fresh Firestore and Auth emulators |

Before running Playwright for the first time, install Chromium:

```sh
npx playwright install chromium
```

CI runs `make lint` (including `shellcheck scripts/deploy.sh`), `make test`, `npm run test:e2e`, `make build`, a `linux/amd64` Docker image build check, workflow checks, secret scanning, spell checking (`typos`), and EditorConfig checks on every pull request.

### Publishing releases

Pushing a version tag matching `v*` (for example, `v0.0.1` or `v1.0.0`) runs [`.github/workflows/release.yml`](.github/workflows/release.yml), which builds the `linux/amd64` container image and pushes `ghcr.io/<owner>/choredojo:<tag>` (plus `:latest` for non-prerelease tags).

**First-release one-time step:** GHCR creates new container packages as **Private** by default even when the repository is public. After pushing the first tag, open the `choredojo` package in GitHub Packages → **Package settings** → **Change visibility** → **Public** so families and Artifact Registry remote repositories can pull releases anonymously.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as described
in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
