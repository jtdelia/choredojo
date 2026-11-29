# ChoreDojo

ChoreDojo is an open-source (MIT), self-hosted chore and allowance tracker for one family. Parents set up chores, habits, allowance, and money rules; kids check off chores, earn money, save toward goals, climb belts, and ask to cash out. Every balance change is recorded in an immutable ledger, and parents approve anything that moves money.

Each family runs its own installation on Google Cloud Run (request-based billing) and Cloud Firestore using a local `.env` file and `make deploy`. Typical family use stays within the Google Cloud free tiers (about $0–1/month).

For product and architecture details, see [docs/SPEC.md](docs/SPEC.md), [docs/PLAN.md](docs/PLAN.md), and [GLOSSARY.md](GLOSSARY.md).

## Self-hosting (one-time setup)

Families deploy published release images from `ghcr.io/jtdelia/choredojo`—you do not need to build the container image yourself.

### Prerequisites

- A Google Cloud account with an active billing account
- [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install)
- Node.js (LTS, `>=22.12.0`) and npm (used by `npx firebase deploy` for `firestore.rules`)
- `git` and `make`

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

### 2. Configure Google sign-in OAuth client (Phase 1)

> **Placeholder — added in Phase 1:** Google sign-in for parents uses Firebase Authentication and Identity Platform with a web OAuth client. Phase 1 will add the Google Cloud console steps here (configuring the OAuth consent screen, creating the web OAuth client, and adding the OAuth variables to `.env`). Skip this step for Phase 0.

### 3. Create `.env`

Copy the example config file (`.env` is gitignored):

```sh
cp .env.example .env
```

Edit `.env` with your values:

```dotenv
GCP_PROJECT_ID=choredojo-family
GCP_REGION=us-west1
SERVICE_NAME=choredojo
APP_VERSION=v0.0.1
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
| `GCP_REGION` | No | `us-west1` | Region for Cloud Run, Firestore, and Artifact Registry (Firestore location cannot be changed after creation) |
| `SERVICE_NAME` | No | `choredojo` | Cloud Run service name and prefix for supporting resources |
| `APP_VERSION` | No | `v0.0.1` | Release tag to deploy from `ghcr.io` (ignored when `IMAGE` is set) |
| `IMAGE_REPOSITORY` | No | `jtdelia/choredojo` | OCI repository path under `ghcr.io`; override only if deploying releases from a fork |
| `IMAGE` | No | — | Full container image URI override (for example, a developer build in your own Artifact Registry) |
| `PARENT_EMAILS` | No | — | Comma-separated allowlisted parent Google account email addresses (`PARENT_EMAILS`); optional in Phase 0, used in Phase 1 |
| `TZ_DEFAULT` | No | `UTC` | Default IANA time zone (`TZ_DEFAULT`) used before first-run setup (for example, `America/Los_Angeles`) |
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

- A Cloud Firestore Native database (`(default)`) with server-side `--delete-protection` (never destructive) and deny-all client security rules from `firestore.rules`
- An Artifact Registry Docker remote repository (`${SERVICE_NAME}-ghcr`) proxying `https://ghcr.io` (Cloud Run cannot pull from `ghcr.io` directly), with an active cleanup policy (`--no-dry-run`: keep 3 recent versions, delete cached images older than 30 days)
- A least-privilege Cloud Run runtime service account (`${SERVICE_NAME}-runtime`) granted only `roles/datastore.user`
- The Cloud Run service with request-based billing (0–2 instances, 512 MiB memory, 1 vCPU, startup probe on `/healthz`) and public invoker access
- An optional monthly USD budget alert (50%, 90%, 100% current spend + 100% forecasted spend) scoped to the project when `BILLING_ACCOUNT_ID` is set

When deployment finishes, `make deploy` prints the `run.app` URL and `/healthz` URL. Verify the health endpoint:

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
