#!/usr/bin/env bash
# Idempotent deployment script for ChoreDojo on Google Cloud Run + Firestore.
#
# Usage:
#   ./scripts/deploy.sh [--dry-run] [--env-file PATH]
#
# Environment overrides:
#   ENV_FILE   Path to .env file (default: <repo-root>/.env)
#   DRY_RUN=1  Validate config and print commands without calling GCP

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

DRY_RUN="${DRY_RUN:-0}"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env}"
TEMP_FILES=()

cleanup() {
  local f
  for f in ${TEMP_FILES[@]+"${TEMP_FILES[@]}"}; do
    rm -f "$f"
  done
}
trap cleanup EXIT

usage() {
  cat <<'EOF'
Usage: ./scripts/deploy.sh [--dry-run] [--env-file PATH]

Options:
  --dry-run          Validate configuration and print GCP commands without executing them
  --env-file PATH    Path to deployment config file (default: .env, or ENV_FILE env var)
  -h, --help         Show this help message
EOF
}

die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

step() {
  printf '\n==> %s\n' "$*"
}

warn() {
  printf 'Warning: %s\n' "$*" >&2
}

format_cmd() {
  local arg out=""
  local safe_re='^[A-Za-z0-9_./:@,=+-]+$'
  for arg in "$@"; do
    if [ -n "$out" ]; then
      out="${out} "
    fi
    if [[ "$arg" =~ $safe_re ]]; then
      out="${out}${arg}"
    else
      out="${out}'${arg//\'/\'\\\'\'}'"
    fi
  done
  printf '%s' "$out"
}

run_cmd() {
  if [ "$DRY_RUN" = "1" ]; then
    printf '[dry-run] %s\n' "$(format_cmd "$@")"
  else
    printf '+ %s\n' "$(format_cmd "$@")"
    "$@"
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN="1"
      shift
      ;;
    --env-file)
      [ "$#" -ge 2 ] || die "--env-file requires a path argument"
      ENV_FILE="$2"
      shift 2
      ;;
    --env-file=*)
      ENV_FILE="${1#*=}"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown argument: $1 (use --help for usage)"
      ;;
  esac
done

case "$DRY_RUN" in
  0|1) ;;
  true|TRUE) DRY_RUN="1" ;;
  false|FALSE) DRY_RUN="0" ;;
  *) die "DRY_RUN must be 0 or 1 (got: ${DRY_RUN})" ;;
esac

# Snapshot which config variables are already exported in the environment so
# explicit environment overrides take precedence over values in .env.
ENV_SET_GCP_PROJECT_ID="${GCP_PROJECT_ID+1}"
ENV_SET_GCP_REGION="${GCP_REGION+1}"
ENV_SET_SERVICE_NAME="${SERVICE_NAME+1}"
ENV_SET_APP_VERSION="${APP_VERSION+1}"
ENV_SET_IMAGE_REPOSITORY="${IMAGE_REPOSITORY+1}"
ENV_SET_IMAGE="${IMAGE+1}"
ENV_SET_PARENT_EMAILS="${PARENT_EMAILS+1}"
ENV_SET_TZ_DEFAULT="${TZ_DEFAULT+1}"
ENV_SET_BILLING_ACCOUNT_ID="${BILLING_ACCOUNT_ID+1}"
ENV_SET_MONTHLY_BUDGET_USD="${MONTHLY_BUDGET_USD+1}"

GCP_PROJECT_ID="${GCP_PROJECT_ID:-}"
GCP_REGION="${GCP_REGION:-}"
SERVICE_NAME="${SERVICE_NAME:-}"
APP_VERSION="${APP_VERSION:-}"
IMAGE_REPOSITORY="${IMAGE_REPOSITORY:-}"
IMAGE="${IMAGE:-}"
PARENT_EMAILS="${PARENT_EMAILS:-}"
TZ_DEFAULT="${TZ_DEFAULT:-}"
BILLING_ACCOUNT_ID="${BILLING_ACCOUNT_ID:-}"
MONTHLY_BUDGET_USD="${MONTHLY_BUDGET_USD:-}"

parse_env_file() {
  local env_file="$1"
  local line_no=0
  local raw_line line key val first_char last_char
  local export_re='^export[[:space:]]+(.+)$'
  local key_re='^[A-Za-z_][A-Za-z0-9_]*$'

  if [ ! -r "$env_file" ] || [ -d "$env_file" ]; then
    die "Configuration file not found: ${env_file}. Copy .env.example to .env and fill in your values."
  fi

  while IFS= read -r raw_line || [ -n "$raw_line" ]; do
    line_no=$((line_no + 1))
    line="${raw_line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"

    if [ -z "$line" ] || [ "${line#\#}" != "$line" ]; then
      continue
    fi

    if [[ "$line" =~ $export_re ]]; then
      line="${BASH_REMATCH[1]}"
    fi

    if [[ "$line" != *=* ]]; then
      die "Malformed line ${line_no} in ${env_file}: expected KEY=VALUE"
    fi

    key="${line%%=*}"
    val="${line#*=}"

    key="${key#"${key%%[![:space:]]*}"}"
    key="${key%"${key##*[![:space:]]}"}"
    val="${val#"${val%%[![:space:]]*}"}"
    val="${val%"${val##*[![:space:]]}"}"

    if [[ ! "$key" =~ $key_re ]]; then
      die "Malformed variable name on line ${line_no} in ${env_file}: ${key}"
    fi

    # Strip one pair of matching outer quotes without any shell expansion.
    if [ "${#val}" -ge 2 ]; then
      first_char="${val:0:1}"
      last_char="${val:${#val}-1:1}"
      if { [ "$first_char" = '"' ] && [ "$last_char" = '"' ]; } ||
        { [ "$first_char" = "'" ] && [ "$last_char" = "'" ]; }; then
        val="${val:1:${#val}-2}"
      fi
    fi

    case "$key" in
      GCP_PROJECT_ID) [ -n "$ENV_SET_GCP_PROJECT_ID" ] || GCP_PROJECT_ID="$val" ;;
      GCP_REGION) [ -n "$ENV_SET_GCP_REGION" ] || GCP_REGION="$val" ;;
      SERVICE_NAME) [ -n "$ENV_SET_SERVICE_NAME" ] || SERVICE_NAME="$val" ;;
      APP_VERSION) [ -n "$ENV_SET_APP_VERSION" ] || APP_VERSION="$val" ;;
      IMAGE_REPOSITORY) [ -n "$ENV_SET_IMAGE_REPOSITORY" ] || IMAGE_REPOSITORY="$val" ;;
      IMAGE) [ -n "$ENV_SET_IMAGE" ] || IMAGE="$val" ;;
      PARENT_EMAILS) [ -n "$ENV_SET_PARENT_EMAILS" ] || PARENT_EMAILS="$val" ;;
      TZ_DEFAULT) [ -n "$ENV_SET_TZ_DEFAULT" ] || TZ_DEFAULT="$val" ;;
      BILLING_ACCOUNT_ID) [ -n "$ENV_SET_BILLING_ACCOUNT_ID" ] || BILLING_ACCOUNT_ID="$val" ;;
      MONTHLY_BUDGET_USD) [ -n "$ENV_SET_MONTHLY_BUDGET_USD" ] || MONTHLY_BUDGET_USD="$val" ;;
      *) ;;
    esac
  done < "$env_file"
}

validate_config() {
  local project_re='^[a-z][a-z0-9-]{4,28}[a-z0-9]$'
  local region_re='^[a-z]+-[a-z]+[0-9]+$'
  local service_re='^[a-z][a-z0-9-]{0,18}[a-z0-9]$'
  local version_re='^[A-Za-z0-9._-]+$'
  local repo_re='^[a-z0-9]+([._/-][a-z0-9]+)*$'
  local image_re='^[a-z0-9][A-Za-z0-9._:/@-]*$'
  local email_re='^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$'
  local tz_re='^[A-Za-z0-9_/+-]+$'
  local billing_re='^[0-9A-Fa-f]{6}-[0-9A-Fa-f]{6}-[0-9A-Fa-f]{6}$'
  local budget_re='^[1-9][0-9]*$'

  if [ -z "$GCP_PROJECT_ID" ]; then
    die "GCP_PROJECT_ID is required. Set it in ${ENV_FILE}."
  fi
  if [ "$GCP_PROJECT_ID" = "your-gcp-project-id" ]; then
    die "GCP_PROJECT_ID is still set to the example placeholder 'your-gcp-project-id'. Set your real Google Cloud project ID in ${ENV_FILE}."
  fi
  if [[ ! "$GCP_PROJECT_ID" =~ $project_re ]]; then
    die "Invalid GCP_PROJECT_ID '${GCP_PROJECT_ID}': must be 6 to 30 lowercase letters, digits, or hyphens, starting with a letter and ending with a letter or digit."
  fi

  if [[ ! "$GCP_REGION" =~ $region_re ]]; then
    die "Invalid GCP_REGION '${GCP_REGION}': must be a valid Google Cloud region identifier such as us-west1."
  fi

  if [[ ! "$SERVICE_NAME" =~ $service_re ]]; then
    die "Invalid SERVICE_NAME '${SERVICE_NAME}': must be 2 to 20 lowercase letters, digits, or hyphens, starting with a letter and ending with a letter or digit."
  fi

  if [[ ! "$APP_VERSION" =~ $version_re ]]; then
    die "Invalid APP_VERSION '${APP_VERSION}': must be a valid container image tag (letters, digits, dots, underscores, or hyphens)."
  fi

  if [[ ! "$IMAGE_REPOSITORY" =~ $repo_re ]]; then
    die "Invalid IMAGE_REPOSITORY '${IMAGE_REPOSITORY}': must be a valid lowercase OCI repository path such as jtdelia/choredojo."
  fi

  if [ -n "$IMAGE" ] && [[ ! "$IMAGE" =~ $image_re ]]; then
    die "Invalid IMAGE '${IMAGE}': must be a valid container image URI without whitespace or shell metacharacters."
  fi

  if [ -n "$PARENT_EMAILS" ]; then
    if [[ "$PARENT_EMAILS" == ,* ]] || [[ "$PARENT_EMAILS" == *, ]]; then
      die "Invalid PARENT_EMAILS '${PARENT_EMAILS}': remove leading or trailing commas."
    fi
    local normalized_emails=""
    local entry trimmed
    local raw_emails=()
    IFS=',' read -r -a raw_emails <<< "$PARENT_EMAILS"
    for entry in "${raw_emails[@]}"; do
      trimmed="${entry#"${entry%%[![:space:]]*}"}"
      trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
      if [ -z "$trimmed" ] || [[ ! "$trimmed" =~ $email_re ]]; then
        die "Invalid PARENT_EMAILS entry '${entry}': every entry must be a valid email address."
      fi
      if [ -n "$normalized_emails" ]; then
        normalized_emails="${normalized_emails},${trimmed}"
      else
        normalized_emails="${trimmed}"
      fi
    done
    PARENT_EMAILS="$normalized_emails"
  fi

  if [[ ! "$TZ_DEFAULT" =~ $tz_re ]]; then
    die "Invalid TZ_DEFAULT '${TZ_DEFAULT}': must be a non-empty IANA time zone name without whitespace."
  fi

  if [ -n "$BILLING_ACCOUNT_ID" ] && [[ ! "$BILLING_ACCOUNT_ID" =~ $billing_re ]]; then
    die "Invalid BILLING_ACCOUNT_ID '${BILLING_ACCOUNT_ID}': must match XXXXXX-XXXXXX-XXXXXX."
  fi

  if [[ ! "$MONTHLY_BUDGET_USD" =~ $budget_re ]]; then
    die "Invalid MONTHLY_BUDGET_USD '${MONTHLY_BUDGET_USD}': must be a whole number of at least 1."
  fi
}

parse_env_file "$ENV_FILE"

# Apply defaults for optional variables.
GCP_REGION="${GCP_REGION:-us-west1}"
SERVICE_NAME="${SERVICE_NAME:-choredojo}"
APP_VERSION="${APP_VERSION:-v0.0.1}"
IMAGE_REPOSITORY="${IMAGE_REPOSITORY:-jtdelia/choredojo}"
TZ_DEFAULT="${TZ_DEFAULT:-UTC}"
MONTHLY_BUDGET_USD="${MONTHLY_BUDGET_USD:-5}"

validate_config

ARTIFACT_REPO="${SERVICE_NAME}-ghcr"
RUNTIME_SA_ID="${SERVICE_NAME}-runtime"
RUNTIME_SA_EMAIL="${RUNTIME_SA_ID}@${GCP_PROJECT_ID}.iam.gserviceaccount.com"
BUDGET_DISPLAY_NAME="${SERVICE_NAME} monthly budget"

if [ -n "$IMAGE" ]; then
  CONTAINER_IMAGE="$IMAGE"
else
  CONTAINER_IMAGE="${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT_ID}/${ARTIFACT_REPO}/${IMAGE_REPOSITORY}:${APP_VERSION}"
fi

# Use ':' as the gcloud --set-env-vars delimiter because PARENT_EMAILS contains
# commas and '@' characters, whereas validated values never contain ':'.
CLOUD_RUN_ENV_VARS="^:^NODE_ENV=production:GOOGLE_CLOUD_PROJECT=${GCP_PROJECT_ID}:PARENT_EMAILS=${PARENT_EMAILS}:TZ_DEFAULT=${TZ_DEFAULT}"

if [ "$DRY_RUN" != "1" ]; then
  command -v gcloud >/dev/null 2>&1 || die "gcloud CLI is required. Install it from https://cloud.google.com/sdk/docs/install"
  command -v npx >/dev/null 2>&1 || die "npx (Node.js) is required to deploy firestore.rules via Firebase CLI."
  if [ ! -x "${REPO_ROOT}/node_modules/.bin/firebase" ] && ! command -v firebase >/dev/null 2>&1; then
    die "Firebase CLI not found. Run 'npm ci' (or install firebase-tools globally) first."
  fi
  [ -f "${REPO_ROOT}/firebase.json" ] || die "Missing ${REPO_ROOT}/firebase.json"
  [ -f "${REPO_ROOT}/firestore.rules" ] || die "Missing ${REPO_ROOT}/firestore.rules"
fi

cd "$REPO_ROOT"

printf 'Deploying ChoreDojo\n'
printf '  Project:  %s\n' "$GCP_PROJECT_ID"
printf '  Region:   %s\n' "$GCP_REGION"
printf '  Service:  %s\n' "$SERVICE_NAME"
printf '  Image:    %s\n' "$CONTAINER_IMAGE"
if [ "$DRY_RUN" = "1" ]; then
  printf '  Mode:     dry-run (no GCP changes will be made)\n'
fi

# 1. Enable required Google Cloud APIs.
step "1/7 Enabling required Google Cloud APIs"
run_cmd gcloud services enable \
  serviceusage.googleapis.com \
  artifactregistry.googleapis.com \
  billingbudgets.googleapis.com \
  cloudresourcemanager.googleapis.com \
  firebaserules.googleapis.com \
  firestore.googleapis.com \
  iam.googleapis.com \
  run.googleapis.com \
  "--project=${GCP_PROJECT_ID}"

# 2. Ensure Firestore Native (default) database exists with delete protection.
step "2/7 Ensuring Firestore Native (default) database exists with delete protection"
if [ "$DRY_RUN" = "1" ]; then
  run_cmd gcloud firestore databases create \
    "--database=(default)" \
    "--location=${GCP_REGION}" \
    "--type=firestore-native" \
    "--delete-protection" \
    "--project=${GCP_PROJECT_ID}"
else
  if existing_location="$(gcloud firestore databases describe \
    "--database=(default)" \
    "--project=${GCP_PROJECT_ID}" \
    "--format=value(locationId)" 2>/dev/null)"; then
    printf 'Firestore (default) database already exists in %s; ensuring delete protection.\n' "$existing_location"
    if [ -n "$existing_location" ] && [ "$existing_location" != "$GCP_REGION" ]; then
      warn "Existing Firestore database is in '${existing_location}', not '${GCP_REGION}'. Firestore location cannot be changed after creation."
    fi
    run_cmd gcloud firestore databases update \
      "--database=(default)" \
      "--delete-protection" \
      "--project=${GCP_PROJECT_ID}" \
      "--quiet"
  else
    run_cmd gcloud firestore databases create \
      "--database=(default)" \
      "--location=${GCP_REGION}" \
      "--type=firestore-native" \
      "--delete-protection" \
      "--project=${GCP_PROJECT_ID}" \
      "--quiet"
  fi
fi

# 3. Deploy deny-all Firestore security rules.
step "3/7 Deploying deny-all firestore.rules"
run_cmd npx firebase deploy --only firestore:rules --project "$GCP_PROJECT_ID" --non-interactive

# 4. Ensure Artifact Registry Docker remote repo exists and configure active cleanup policy.
step "4/7 Ensuring Artifact Registry remote repository ${ARTIFACT_REPO} and cleanup policy"
POLICY_FILE="$(mktemp)"
TEMP_FILES+=("$POLICY_FILE")
cat <<'EOF' > "$POLICY_FILE"
[
  {
    "name": "delete-old-cached-images",
    "action": {
      "type": "Delete"
    },
    "condition": {
      "tagState": "any",
      "olderThan": "2592000s"
    }
  },
  {
    "name": "keep-recent-versions",
    "action": {
      "type": "Keep"
    },
    "mostRecentVersions": {
      "keepCount": 3
    }
  }
]
EOF

if [ "$DRY_RUN" = "1" ]; then
  run_cmd gcloud artifacts repositories create "$ARTIFACT_REPO" \
    "--location=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" \
    "--repository-format=docker" \
    "--mode=remote-repository" \
    "--remote-docker-repo=https://ghcr.io" \
    "--description=Remote Docker repository proxying ghcr.io for ChoreDojo releases"
  run_cmd gcloud artifacts repositories set-cleanup-policies "$ARTIFACT_REPO" \
    "--location=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" \
    "--policy=${POLICY_FILE}" \
    "--no-dry-run"
else
  if gcloud artifacts repositories describe "$ARTIFACT_REPO" \
    "--location=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" >/dev/null 2>&1; then
    printf 'Artifact Registry repository %s already exists in %s.\n' "$ARTIFACT_REPO" "$GCP_REGION"
  else
    run_cmd gcloud artifacts repositories create "$ARTIFACT_REPO" \
      "--location=${GCP_REGION}" \
      "--project=${GCP_PROJECT_ID}" \
      "--repository-format=docker" \
      "--mode=remote-repository" \
      "--remote-docker-repo=https://ghcr.io" \
      "--description=Remote Docker repository proxying ghcr.io for ChoreDojo releases" \
      "--quiet"
  fi
  run_cmd gcloud artifacts repositories set-cleanup-policies "$ARTIFACT_REPO" \
    "--location=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" \
    "--policy=${POLICY_FILE}" \
    "--no-dry-run" \
    "--quiet"
fi

# 5. Ensure least-privilege runtime service account exists with roles/datastore.user.
step "5/7 Ensuring runtime service account ${RUNTIME_SA_EMAIL}"
sa_created="0"
if [ "$DRY_RUN" = "1" ]; then
  run_cmd gcloud iam service-accounts create "$RUNTIME_SA_ID" \
    "--project=${GCP_PROJECT_ID}" \
    "--display-name=ChoreDojo Cloud Run runtime" \
    "--description=Least-privilege runtime identity for the ChoreDojo Cloud Run service"
else
  if gcloud iam service-accounts describe "$RUNTIME_SA_EMAIL" \
    "--project=${GCP_PROJECT_ID}" >/dev/null 2>&1; then
    printf 'Runtime service account %s already exists.\n' "$RUNTIME_SA_EMAIL"
  else
    run_cmd gcloud iam service-accounts create "$RUNTIME_SA_ID" \
      "--project=${GCP_PROJECT_ID}" \
      "--display-name=ChoreDojo Cloud Run runtime" \
      "--description=Least-privilege runtime identity for the ChoreDojo Cloud Run service" \
      "--quiet"
    sa_created="1"
  fi
fi

run_cmd gcloud projects add-iam-policy-binding "$GCP_PROJECT_ID" \
  "--member=serviceAccount:${RUNTIME_SA_EMAIL}" \
  "--role=roles/datastore.user" \
  "--condition=None" \
  "--quiet"

if [ "$DRY_RUN" != "1" ] && [ "$sa_created" = "1" ]; then
  printf 'Waiting 15s for IAM propagation on newly created service account...\n'
  sleep 15
fi

# 6. Deploy Cloud Run service.
step "6/7 Deploying Cloud Run service ${SERVICE_NAME}"
run_cmd gcloud run deploy "$SERVICE_NAME" \
  "--project=${GCP_PROJECT_ID}" \
  "--region=${GCP_REGION}" \
  "--image=${CONTAINER_IMAGE}" \
  "--service-account=${RUNTIME_SA_EMAIL}" \
  "--memory=512Mi" \
  "--cpu=1" \
  "--min-instances=0" \
  "--max-instances=2" \
  "--cpu-throttling" \
  "--cpu-boost" \
  "--port=8080" \
  "--ingress=all" \
  "--allow-unauthenticated" \
  "--startup-probe=httpGet.path=/healthz,httpGet.port=8080,initialDelaySeconds=0,periodSeconds=10,timeoutSeconds=5,failureThreshold=3" \
  "--set-env-vars=${CLOUD_RUN_ENV_VARS}" \
  "--quiet"

# 7. Ensure optional monthly USD budget alert exists when BILLING_ACCOUNT_ID is set.
step "7/7 Monthly USD budget alert"
if [ -z "$BILLING_ACCOUNT_ID" ]; then
  printf 'Skipping monthly budget alert (BILLING_ACCOUNT_ID is not set).\n'
elif [ "$DRY_RUN" = "1" ]; then
  run_cmd gcloud projects describe "$GCP_PROJECT_ID" \
    "--format=value(projectNumber)"
  run_cmd gcloud billing budgets create \
    "--billing-account=${BILLING_ACCOUNT_ID}" \
    "--display-name=${BUDGET_DISPLAY_NAME}" \
    "--budget-amount=${MONTHLY_BUDGET_USD}USD" \
    "--calendar-period=month" \
    "--filter-projects=projects/<project-number>" \
    "--threshold-rule=percent=0.5,basis=current-spend" \
    "--threshold-rule=percent=0.9,basis=current-spend" \
    "--threshold-rule=percent=1.0,basis=current-spend" \
    "--threshold-rule=percent=1.0,basis=forecasted-spend"
else
  project_number="$(gcloud projects describe "$GCP_PROJECT_ID" "--format=value(projectNumber)")"
  if [[ ! "$project_number" =~ ^[0-9]+$ ]]; then
    die "Could not resolve numeric project number for project '${GCP_PROJECT_ID}'."
  fi
  project_filter="projects/${project_number}"

  budgets_json="$(gcloud billing budgets list \
    "--billing-account=${BILLING_ACCOUNT_ID}" \
    "--format=json")"

  existing_budget="$(
    BUDGET_DISPLAY_NAME_ARG="$BUDGET_DISPLAY_NAME" \
    PROJECT_FILTER_ARG="$project_filter" \
    node -e '
      const fs = require("node:fs");
      const raw = fs.readFileSync(0, "utf8").trim();
      const items = raw ? JSON.parse(raw) : [];
      const displayName = process.env.BUDGET_DISPLAY_NAME_ARG;
      const projectFilter = process.env.PROJECT_FILTER_ARG;
      const match = items.find((b) =>
        b &&
        b.displayName === displayName &&
        Array.isArray(b.budgetFilter?.projects) &&
        b.budgetFilter.projects.length === 1 &&
        b.budgetFilter.projects[0] === projectFilter
      );
      if (match && typeof match.name === "string") {
        process.stdout.write(match.name);
      }
    ' <<< "$budgets_json"
  )"

  if [ -n "$existing_budget" ]; then
    printf 'Updating existing budget %s (%s).\n' "$BUDGET_DISPLAY_NAME" "$existing_budget"
    run_cmd gcloud billing budgets update "$existing_budget" \
      "--billing-account=${BILLING_ACCOUNT_ID}" \
      "--budget-amount=${MONTHLY_BUDGET_USD}USD" \
      "--calendar-period=month" \
      "--filter-projects=${project_filter}" \
      "--quiet"
  else
    run_cmd gcloud billing budgets create \
      "--billing-account=${BILLING_ACCOUNT_ID}" \
      "--display-name=${BUDGET_DISPLAY_NAME}" \
      "--budget-amount=${MONTHLY_BUDGET_USD}USD" \
      "--calendar-period=month" \
      "--filter-projects=${project_filter}" \
      "--threshold-rule=percent=0.5,basis=current-spend" \
      "--threshold-rule=percent=0.9,basis=current-spend" \
      "--threshold-rule=percent=1.0,basis=current-spend" \
      "--threshold-rule=percent=1.0,basis=forecasted-spend" \
      "--quiet"
  fi
fi

# Print deployed service URLs.
step "Deployment complete"
if [ "$DRY_RUN" = "1" ]; then
  run_cmd gcloud run services describe "$SERVICE_NAME" \
    "--region=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" \
    "--format=value(status.url)"
  printf 'Dry run succeeded. Run without --dry-run to deploy and check <service-url>/healthz.\n'
else
  service_url="$(gcloud run services describe "$SERVICE_NAME" \
    "--region=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" \
    "--format=value(status.url)")"
  printf 'App URL:    %s\n' "$service_url"
  printf 'Health URL: %s/healthz\n' "$service_url"
fi
