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
ENV_SET_GOOGLE_OAUTH_CLIENT_ID="${GOOGLE_OAUTH_CLIENT_ID+1}"
ENV_SET_GOOGLE_OAUTH_CLIENT_SECRET="${GOOGLE_OAUTH_CLIENT_SECRET+1}"
ENV_SET_TZ_DEFAULT="${TZ_DEFAULT+1}"
ENV_SET_BACKUP_BUCKET="${BACKUP_BUCKET+1}"
ENV_SET_BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS+1}"
ENV_SET_TICK_AUDIENCE="${TICK_AUDIENCE+1}"
ENV_SET_BILLING_ACCOUNT_ID="${BILLING_ACCOUNT_ID+1}"
ENV_SET_MONTHLY_BUDGET_USD="${MONTHLY_BUDGET_USD+1}"

GCP_PROJECT_ID="${GCP_PROJECT_ID:-}"
GCP_REGION="${GCP_REGION:-}"
SERVICE_NAME="${SERVICE_NAME:-}"
APP_VERSION="${APP_VERSION:-}"
IMAGE_REPOSITORY="${IMAGE_REPOSITORY:-}"
IMAGE="${IMAGE:-}"
PARENT_EMAILS="${PARENT_EMAILS:-}"
GOOGLE_OAUTH_CLIENT_ID="${GOOGLE_OAUTH_CLIENT_ID:-}"
GOOGLE_OAUTH_CLIENT_SECRET="${GOOGLE_OAUTH_CLIENT_SECRET:-}"
TZ_DEFAULT="${TZ_DEFAULT:-}"
BACKUP_BUCKET="${BACKUP_BUCKET:-}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-}"
TICK_AUDIENCE="${TICK_AUDIENCE:-}"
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
      GOOGLE_OAUTH_CLIENT_ID) [ -n "$ENV_SET_GOOGLE_OAUTH_CLIENT_ID" ] || GOOGLE_OAUTH_CLIENT_ID="$val" ;;
      GOOGLE_OAUTH_CLIENT_SECRET) [ -n "$ENV_SET_GOOGLE_OAUTH_CLIENT_SECRET" ] || GOOGLE_OAUTH_CLIENT_SECRET="$val" ;;
      TZ_DEFAULT) [ -n "$ENV_SET_TZ_DEFAULT" ] || TZ_DEFAULT="$val" ;;
      BACKUP_BUCKET) [ -n "$ENV_SET_BACKUP_BUCKET" ] || BACKUP_BUCKET="$val" ;;
      BACKUP_RETENTION_DAYS) [ -n "$ENV_SET_BACKUP_RETENTION_DAYS" ] || BACKUP_RETENTION_DAYS="$val" ;;
      TICK_AUDIENCE) [ -n "$ENV_SET_TICK_AUDIENCE" ] || TICK_AUDIENCE="$val" ;;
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
  local oauth_client_id_re='^[A-Za-z0-9][A-Za-z0-9._-]*\.apps\.googleusercontent\.com$'
  local oauth_secret_re='^[^[:space:][:cntrl:]]+$'
  local tz_re='^[A-Za-z0-9_/+-]+$'
  local bucket_re='^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$'
  local positive_int_re='^[1-9][0-9]*$'
  local tick_audience_re='^https://[^[:space:][:cntrl:]|]+$'
  local billing_re='^[0-9A-Fa-f]{6}-[0-9A-Fa-f]{6}-[0-9A-Fa-f]{6}$'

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

  if [ -n "$GOOGLE_OAUTH_CLIENT_ID" ] && [ -z "$GOOGLE_OAUTH_CLIENT_SECRET" ]; then
    die "GOOGLE_OAUTH_CLIENT_SECRET is required when GOOGLE_OAUTH_CLIENT_ID is set. Set both in ${ENV_FILE} or omit both."
  fi
  if [ -z "$GOOGLE_OAUTH_CLIENT_ID" ] && [ -n "$GOOGLE_OAUTH_CLIENT_SECRET" ]; then
    die "GOOGLE_OAUTH_CLIENT_ID is required when GOOGLE_OAUTH_CLIENT_SECRET is set. Set both in ${ENV_FILE} or omit both."
  fi
  if [ -n "$GOOGLE_OAUTH_CLIENT_ID" ]; then
    if [ "$GOOGLE_OAUTH_CLIENT_ID" = "your-google-oauth-client-id.apps.googleusercontent.com" ]; then
      die "GOOGLE_OAUTH_CLIENT_ID is still set to the example placeholder. Set your real Web OAuth client ID in ${ENV_FILE}."
    fi
    if [[ ! "$GOOGLE_OAUTH_CLIENT_ID" =~ $oauth_client_id_re ]]; then
      die "Invalid GOOGLE_OAUTH_CLIENT_ID '${GOOGLE_OAUTH_CLIENT_ID}': must be a Google Web OAuth client ID ending in .apps.googleusercontent.com."
    fi
    if [ "$GOOGLE_OAUTH_CLIENT_SECRET" = "your-google-oauth-client-secret" ]; then
      die "GOOGLE_OAUTH_CLIENT_SECRET is still set to the example placeholder. Set your real Web OAuth client secret in ${ENV_FILE}."
    fi
    if [[ ! "$GOOGLE_OAUTH_CLIENT_SECRET" =~ $oauth_secret_re ]]; then
      die "Invalid GOOGLE_OAUTH_CLIENT_SECRET: must not contain whitespace or control characters."
    fi
  fi

  if [[ ! "$TZ_DEFAULT" =~ $tz_re ]]; then
    die "Invalid TZ_DEFAULT '${TZ_DEFAULT}': must be a non-empty IANA time zone name without whitespace."
  fi

  if [ -n "$BACKUP_BUCKET" ]; then
    if [[ "$BACKUP_BUCKET" == gs://* ]]; then
      die "Invalid BACKUP_BUCKET '${BACKUP_BUCKET}': omit the 'gs://' prefix and provide only the bucket name."
    fi
    if [ "$BACKUP_BUCKET" = "your-gcp-project-id-choredojo-backups" ]; then
      die "BACKUP_BUCKET is still set to the example placeholder. Set your own bucket name or omit it to use the default."
    fi
    if [[ ! "$BACKUP_BUCKET" =~ $bucket_re ]] || [[ "$BACKUP_BUCKET" == *..* ]]; then
      die "Invalid BACKUP_BUCKET '${BACKUP_BUCKET}': must be 3 to 63 lowercase letters, digits, hyphens, underscores, or single dots, starting and ending with a letter or digit."
    fi
  fi

  if [[ ! "$BACKUP_RETENTION_DAYS" =~ $positive_int_re ]]; then
    die "Invalid BACKUP_RETENTION_DAYS '${BACKUP_RETENTION_DAYS}': must be a whole number of at least 1."
  fi

  if [ -n "$TICK_AUDIENCE" ] && [[ ! "$TICK_AUDIENCE" =~ $tick_audience_re ]]; then
    die "Invalid TICK_AUDIENCE '${TICK_AUDIENCE}': must be an https:// URI without whitespace, control characters, or '|'."
  fi

  if [ -n "$BILLING_ACCOUNT_ID" ] && [[ ! "$BILLING_ACCOUNT_ID" =~ $billing_re ]]; then
    die "Invalid BILLING_ACCOUNT_ID '${BILLING_ACCOUNT_ID}': must match XXXXXX-XXXXXX-XXXXXX."
  fi

  if [[ ! "$MONTHLY_BUDGET_USD" =~ $positive_int_re ]]; then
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
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
MONTHLY_BUDGET_USD="${MONTHLY_BUDGET_USD:-5}"

validate_config

BACKUP_BUCKET="${BACKUP_BUCKET:-${GCP_PROJECT_ID}-${SERVICE_NAME}-backups}"

ARTIFACT_REPO="${SERVICE_NAME}-ghcr"
FIREBASE_WEB_APP_NAME="${SERVICE_NAME}-web"
RUNTIME_SA_ID="${SERVICE_NAME}-runtime"
RUNTIME_SA_EMAIL="${RUNTIME_SA_ID}@${GCP_PROJECT_ID}.iam.gserviceaccount.com"
SCHEDULER_SA_ID="${SERVICE_NAME}-scheduler"
SCHEDULER_SA_EMAIL="${SCHEDULER_SA_ID}@${GCP_PROJECT_ID}.iam.gserviceaccount.com"
TICK_JOB_NAME="${SERVICE_NAME}-tick"
BACKUP_JOB_NAME="${SERVICE_NAME}-backup"
BUDGET_DISPLAY_NAME="${SERVICE_NAME} monthly budget"

if [ -n "$IMAGE" ]; then
  CONTAINER_IMAGE="$IMAGE"
else
  CONTAINER_IMAGE="${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT_ID}/${ARTIFACT_REPO}/${IMAGE_REPOSITORY}:${APP_VERSION}"
fi

ITK_HTTP_STATUS=""
ITK_BODY_FILE=""
CURL_AUTH_CFG=""

init_identitytoolkit_auth() {
  local access_token
  access_token="$(gcloud auth print-access-token)"
  if [ -z "$access_token" ]; then
    die "Could not obtain Google Cloud access token via 'gcloud auth print-access-token'."
  fi
  CURL_AUTH_CFG="$(mktemp)"
  chmod 600 "$CURL_AUTH_CFG"
  TEMP_FILES+=("$CURL_AUTH_CFG")
  printf 'header = "Authorization: Bearer %s"\nheader = "X-Goog-User-Project: %s"\n' \
    "$access_token" "$GCP_PROJECT_ID" > "$CURL_AUTH_CFG"

  ITK_BODY_FILE="$(mktemp)"
  chmod 600 "$ITK_BODY_FILE"
  TEMP_FILES+=("$ITK_BODY_FILE")
}

identitytoolkit_request() {
  local method="$1"
  local url="$2"
  local payload_file="${3:-}"
  local curl_args=(-sS -K "$CURL_AUTH_CFG" -X "$method" -o "$ITK_BODY_FILE" -w '%{http_code}')

  if [ -n "$payload_file" ]; then
    curl_args+=(-H 'Content-Type: application/json' --data-binary "@${payload_file}")
  fi

  ITK_HTTP_STATUS="$(curl "${curl_args[@]}" "$url")"
}

extract_api_error() {
  local body_file="$1"
  REDACT_SECRET="$GOOGLE_OAUTH_CLIENT_SECRET" \
  node -e '
    const fs = require("node:fs");
    const raw = fs.readFileSync(process.argv[1], "utf8").trim();
    const secret = process.env.REDACT_SECRET || "";
    const sanitize = (text) => (secret ? text.split(secret).join("<redacted>") : text);
    try {
      const parsed = JSON.parse(raw);
      const msg = parsed && parsed.error && typeof parsed.error.message === "string"
        ? parsed.error.message
        : "unexpected API error";
      process.stdout.write(sanitize(msg));
    } catch {
      process.stdout.write("unexpected non-JSON API response");
    }
  ' "$body_file"
}

if [ "$DRY_RUN" != "1" ]; then
  command -v gcloud >/dev/null 2>&1 || die "gcloud CLI is required. Install it from https://cloud.google.com/sdk/docs/install"
  command -v npx >/dev/null 2>&1 || die "npx (Node.js) is required to manage Firebase resources."
  command -v node >/dev/null 2>&1 || die "node (Node.js) is required by scripts/deploy.sh."
  command -v curl >/dev/null 2>&1 || die "curl is required to configure Identity Platform."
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
step "1/10 Enabling required Google Cloud APIs"
run_cmd gcloud services enable \
  serviceusage.googleapis.com \
  artifactregistry.googleapis.com \
  billingbudgets.googleapis.com \
  cloudresourcemanager.googleapis.com \
  cloudscheduler.googleapis.com \
  firebase.googleapis.com \
  firebaserules.googleapis.com \
  firestore.googleapis.com \
  iam.googleapis.com \
  identitytoolkit.googleapis.com \
  run.googleapis.com \
  storage.googleapis.com \
  "--project=${GCP_PROJECT_ID}"

# 2. Ensure Firestore Native (default) database exists with delete protection.
step "2/10 Ensuring Firestore Native (default) database exists with delete protection"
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

# 3. Ensure Firebase is enabled on the project, deploy firestore.rules, and fetch web SDK config.
step "3/10 Ensuring Firebase project, firestore.rules, and Firebase web app ${FIREBASE_WEB_APP_NAME}"
PUBLIC_FIREBASE_API_KEY=""
PUBLIC_FIREBASE_AUTH_DOMAIN=""
PUBLIC_FIREBASE_PROJECT_ID=""
PUBLIC_FIREBASE_APP_ID=""

if [ "$DRY_RUN" = "1" ]; then
  run_cmd npx firebase projects:addfirebase "$GCP_PROJECT_ID" --non-interactive
  run_cmd npx firebase deploy --only firestore:rules --project "$GCP_PROJECT_ID" --non-interactive
  run_cmd npx firebase apps:create WEB "$FIREBASE_WEB_APP_NAME" --project "$GCP_PROJECT_ID" --json --non-interactive
  run_cmd npx firebase apps:sdkconfig WEB "<firebase-app-id>" --project "$GCP_PROJECT_ID" --json
  PUBLIC_FIREBASE_API_KEY="<firebase-api-key>"
  PUBLIC_FIREBASE_AUTH_DOMAIN="${GCP_PROJECT_ID}.firebaseapp.com"
  PUBLIC_FIREBASE_PROJECT_ID="${GCP_PROJECT_ID}"
  PUBLIC_FIREBASE_APP_ID="<firebase-app-id>"
else
  projects_json="$(npx firebase projects:list --json)"
  has_firebase="$(
    PROJECT_ID_ARG="$GCP_PROJECT_ID" \
    node -e '
      const fs = require("node:fs");
      const raw = fs.readFileSync(0, "utf8").trim();
      const parsed = raw ? JSON.parse(raw) : {};
      const items = Array.isArray(parsed.result)
        ? parsed.result
        : (Array.isArray(parsed) ? parsed : []);
      const found = items.some((p) => p && p.projectId === process.env.PROJECT_ID_ARG);
      process.stdout.write(found ? "1" : "0");
    ' <<< "$projects_json"
  )"

  if [ "$has_firebase" = "1" ]; then
    printf 'Firebase is already enabled on project %s.\n' "$GCP_PROJECT_ID"
  else
    run_cmd npx firebase projects:addfirebase "$GCP_PROJECT_ID" --non-interactive
  fi

  run_cmd npx firebase deploy --only firestore:rules --project "$GCP_PROJECT_ID" --non-interactive

  apps_json="$(npx firebase apps:list WEB --project "$GCP_PROJECT_ID" --json)"
  web_app_id="$(
    WEB_APP_NAME_ARG="$FIREBASE_WEB_APP_NAME" \
    node -e '
      const fs = require("node:fs");
      const raw = fs.readFileSync(0, "utf8").trim();
      const parsed = raw ? JSON.parse(raw) : {};
      const items = Array.isArray(parsed.result)
        ? parsed.result
        : (Array.isArray(parsed) ? parsed : []);
      const match = items.find(
        (a) => a && a.displayName === process.env.WEB_APP_NAME_ARG && typeof a.appId === "string"
      );
      if (match) {
        process.stdout.write(match.appId);
      }
    ' <<< "$apps_json"
  )"

  if [ -n "$web_app_id" ]; then
    printf 'Firebase web app %s (%s) already exists.\n' "$FIREBASE_WEB_APP_NAME" "$web_app_id"
  else
    printf '+ %s\n' "$(format_cmd npx firebase apps:create WEB "$FIREBASE_WEB_APP_NAME" --project "$GCP_PROJECT_ID" --json --non-interactive)"
    create_app_json="$(npx firebase apps:create WEB "$FIREBASE_WEB_APP_NAME" --project "$GCP_PROJECT_ID" --json --non-interactive)"
    web_app_id="$(
      node -e '
        const fs = require("node:fs");
        const raw = fs.readFileSync(0, "utf8").trim();
        const parsed = raw ? JSON.parse(raw) : {};
        const result = parsed.result ?? parsed;
        if (result && typeof result.appId === "string") {
          process.stdout.write(result.appId);
        }
      ' <<< "$create_app_json"
    )"
    if [ -z "$web_app_id" ]; then
      die "Could not determine Firebase web app ID after creating '${FIREBASE_WEB_APP_NAME}'."
    fi
  fi

  sdk_config_json="$(npx firebase apps:sdkconfig WEB "$web_app_id" --project "$GCP_PROJECT_ID" --json)"
  sdk_values="$(
    node -e '
      const fs = require("node:fs");
      const raw = fs.readFileSync(0, "utf8").trim();
      const parsed = raw ? JSON.parse(raw) : {};
      const result = parsed.result ?? parsed;
      let cfg = result.sdkConfig;
      if (!cfg && typeof result.fileContents === "string") {
        cfg = JSON.parse(result.fileContents);
      }
      if (!cfg || typeof cfg !== "object") {
        cfg = result;
      }
      for (const key of ["apiKey", "authDomain", "projectId", "appId"]) {
        const val = typeof cfg[key] === "string" ? cfg[key].trim() : "";
        if (!val || /[\s|]/.test(val)) {
          process.stderr.write("Missing or invalid Firebase web SDK config field: " + key + "\n");
          process.exit(1);
        }
        process.stdout.write(val + "\n");
      }
    ' <<< "$sdk_config_json"
  )"

  sdk_lines=()
  while IFS= read -r line; do
    sdk_lines+=("$line")
  done <<< "$sdk_values"

  if [ "${#sdk_lines[@]}" -ne 4 ]; then
    die "Failed to extract Firebase web SDK config for app '${web_app_id}'."
  fi

  PUBLIC_FIREBASE_API_KEY="${sdk_lines[0]}"
  PUBLIC_FIREBASE_AUTH_DOMAIN="${sdk_lines[1]}"
  PUBLIC_FIREBASE_PROJECT_ID="${sdk_lines[2]}"
  PUBLIC_FIREBASE_APP_ID="${sdk_lines[3]}"
fi

# 4. Ensure Artifact Registry Docker remote repo exists and configure active cleanup policy.
step "4/10 Ensuring Artifact Registry remote repository ${ARTIFACT_REPO} and cleanup policy"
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

# 5. Ensure least-privilege runtime and scheduler service accounts exist with required roles.
step "5/10 Ensuring runtime and scheduler service accounts"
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

if [ "$DRY_RUN" = "1" ]; then
  run_cmd gcloud iam service-accounts create "$SCHEDULER_SA_ID" \
    "--project=${GCP_PROJECT_ID}" \
    "--display-name=ChoreDojo Cloud Scheduler" \
    "--description=Least-privilege identity for ChoreDojo Cloud Scheduler tick and nightly Firestore export jobs"
else
  if gcloud iam service-accounts describe "$SCHEDULER_SA_EMAIL" \
    "--project=${GCP_PROJECT_ID}" >/dev/null 2>&1; then
    printf 'Scheduler service account %s already exists.\n' "$SCHEDULER_SA_EMAIL"
  else
    run_cmd gcloud iam service-accounts create "$SCHEDULER_SA_ID" \
      "--project=${GCP_PROJECT_ID}" \
      "--display-name=ChoreDojo Cloud Scheduler" \
      "--description=Least-privilege identity for ChoreDojo Cloud Scheduler tick and nightly Firestore export jobs" \
      "--quiet"
    sa_created="1"
  fi
fi

run_cmd gcloud projects add-iam-policy-binding "$GCP_PROJECT_ID" \
  "--member=serviceAccount:${SCHEDULER_SA_EMAIL}" \
  "--role=roles/datastore.importExportAdmin" \
  "--condition=None" \
  "--quiet"

if [ "$DRY_RUN" != "1" ] && [ "$sa_created" = "1" ]; then
  printf 'Waiting 15s for IAM propagation on newly created service account(s)...\n'
  sleep 15
fi

# 6. Deploy Cloud Run service.
# Use '|' as the gcloud --set-env-vars delimiter because PARENT_EMAILS contains
# commas and PUBLIC_FIREBASE_APP_ID contains colons (e.g. 1:123:web:abc),
# whereas validated values never contain '|'.
# GOOGLE_OAUTH_CLIENT_SECRET is intentionally NEVER passed to Cloud Run.
CLOUD_RUN_ENV_VARS="^|^NODE_ENV=production|GOOGLE_CLOUD_PROJECT=${GCP_PROJECT_ID}|PARENT_EMAILS=${PARENT_EMAILS}|TZ_DEFAULT=${TZ_DEFAULT}|PUBLIC_FIREBASE_API_KEY=${PUBLIC_FIREBASE_API_KEY}|PUBLIC_FIREBASE_AUTH_DOMAIN=${PUBLIC_FIREBASE_AUTH_DOMAIN}|PUBLIC_FIREBASE_PROJECT_ID=${PUBLIC_FIREBASE_PROJECT_ID}|PUBLIC_FIREBASE_APP_ID=${PUBLIC_FIREBASE_APP_ID}|SCHEDULER_SERVICE_ACCOUNT_EMAIL=${SCHEDULER_SA_EMAIL}"
if [ -n "$TICK_AUDIENCE" ]; then
  CLOUD_RUN_ENV_VARS="${CLOUD_RUN_ENV_VARS}|TICK_AUDIENCE=${TICK_AUDIENCE}"
fi

step "6/10 Deploying Cloud Run service ${SERVICE_NAME}"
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

service_url=""
if [ "$DRY_RUN" = "1" ]; then
  run_cmd gcloud run services describe "$SERVICE_NAME" \
    "--region=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" \
    "--format=value(status.url)"
else
  service_url="$(gcloud run services describe "$SERVICE_NAME" \
    "--region=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" \
    "--format=value(status.url)")"
  if [ -z "$service_url" ]; then
    die "Could not resolve Cloud Run service URL for '${SERVICE_NAME}'."
  fi
  service_url="${service_url%/}"
fi

# Always pin TICK_AUDIENCE on Cloud Run so the OIDC verifier never falls back to request headers.
if [ -z "$TICK_AUDIENCE" ]; then
  if [ "$DRY_RUN" = "1" ]; then
    pinned_tick_audience="https://<cloud-run-hostname>/internal/tick"
  else
    pinned_tick_audience="${service_url}/internal/tick"
  fi
  run_cmd gcloud run services update "$SERVICE_NAME" \
    "--project=${GCP_PROJECT_ID}" \
    "--region=${GCP_REGION}" \
    "--update-env-vars=^|^TICK_AUDIENCE=${pinned_tick_audience}" \
    "--quiet"
fi

# 7. Configure Identity Platform (Google sign-in provider and authorized domains).
step "7/10 Configuring Identity Platform Google sign-in and authorized domains"
ITK_INIT_URL="https://identitytoolkit.googleapis.com/v2/projects/${GCP_PROJECT_ID}/identityPlatform:initializeAuth"
ITK_CONFIG_URL="https://identitytoolkit.googleapis.com/admin/v2/projects/${GCP_PROJECT_ID}/config"
ITK_GOOGLE_IDP_COLLECTION_URL="https://identitytoolkit.googleapis.com/admin/v2/projects/${GCP_PROJECT_ID}/defaultSupportedIdpConfigs"
ITK_GOOGLE_IDP_URL="${ITK_GOOGLE_IDP_COLLECTION_URL}/google.com"

if [ "$DRY_RUN" = "1" ]; then
  run_cmd gcloud auth print-access-token
  printf '[dry-run] POST %s (if Identity Platform is not yet initialized)\n' "$ITK_INIT_URL"
  if [ -n "$GOOGLE_OAUTH_CLIENT_ID" ]; then
    printf '[dry-run] POST %s?idpId=google.com (if missing) or PATCH %s?updateMask=enabled,clientId,clientSecret (enabled=true, clientId=%s, clientSecret=<redacted>)\n' \
      "$ITK_GOOGLE_IDP_COLLECTION_URL" "$ITK_GOOGLE_IDP_URL" "$GOOGLE_OAUTH_CLIENT_ID"
  else
    printf 'Skipping Identity Platform Google provider configuration (GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET are not set).\n'
  fi
  printf '[dry-run] PATCH %s?updateMask=authorizedDomains (ensuring localhost, %s.firebaseapp.com, %s.web.app, <cloud-run-hostname>)\n' \
    "$ITK_CONFIG_URL" "$GCP_PROJECT_ID" "$GCP_PROJECT_ID"
else
  init_identitytoolkit_auth

  identitytoolkit_request GET "$ITK_CONFIG_URL"
  if [ "$ITK_HTTP_STATUS" = "404" ]; then
    printf '+ POST %s\n' "$ITK_INIT_URL"
    empty_json_file="$(mktemp)"
    chmod 600 "$empty_json_file"
    TEMP_FILES+=("$empty_json_file")
    printf '{}' > "$empty_json_file"
    identitytoolkit_request POST "$ITK_INIT_URL" "$empty_json_file"
    if [ "$ITK_HTTP_STATUS" != "200" ] && [ "$ITK_HTTP_STATUS" != "409" ]; then
      die "Failed to initialize Identity Platform (HTTP ${ITK_HTTP_STATUS}): $(extract_api_error "$ITK_BODY_FILE")"
    fi
    identitytoolkit_request GET "$ITK_CONFIG_URL"
  fi
  if [ "$ITK_HTTP_STATUS" != "200" ]; then
    die "Failed to read Identity Platform config (HTTP ${ITK_HTTP_STATUS}): $(extract_api_error "$ITK_BODY_FILE")"
  fi

  config_snapshot_file="$(mktemp)"
  chmod 600 "$config_snapshot_file"
  TEMP_FILES+=("$config_snapshot_file")
  cp -f "$ITK_BODY_FILE" "$config_snapshot_file"

  if [ -z "$GOOGLE_OAUTH_CLIENT_ID" ]; then
    printf 'Skipping Identity Platform Google provider configuration (GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET are not set).\n'
  else
    idp_payload_file="$(mktemp)"
    chmod 600 "$idp_payload_file"
    TEMP_FILES+=("$idp_payload_file")
    OAUTH_CLIENT_ID_ARG="$GOOGLE_OAUTH_CLIENT_ID" \
    OAUTH_CLIENT_SECRET_ARG="$GOOGLE_OAUTH_CLIENT_SECRET" \
    IDP_PAYLOAD_OUT="$idp_payload_file" \
    node -e '
      const fs = require("node:fs");
      fs.writeFileSync(
        process.env.IDP_PAYLOAD_OUT,
        JSON.stringify({
          enabled: true,
          clientId: process.env.OAUTH_CLIENT_ID_ARG,
          clientSecret: process.env.OAUTH_CLIENT_SECRET_ARG
        })
      );
    '

    identitytoolkit_request GET "$ITK_GOOGLE_IDP_URL"
    if [ "$ITK_HTTP_STATUS" = "200" ]; then
      printf '+ PATCH %s?updateMask=enabled,clientId,clientSecret (clientId=%s, clientSecret=<redacted>)\n' \
        "$ITK_GOOGLE_IDP_URL" "$GOOGLE_OAUTH_CLIENT_ID"
      identitytoolkit_request PATCH \
        "${ITK_GOOGLE_IDP_URL}?updateMask=enabled,clientId,clientSecret" \
        "$idp_payload_file"
      if [ "$ITK_HTTP_STATUS" != "200" ]; then
        die "Failed to update Identity Platform Google provider (HTTP ${ITK_HTTP_STATUS}): $(extract_api_error "$ITK_BODY_FILE")"
      fi
    elif [ "$ITK_HTTP_STATUS" = "404" ]; then
      printf '+ POST %s?idpId=google.com (clientId=%s, clientSecret=<redacted>)\n' \
        "$ITK_GOOGLE_IDP_COLLECTION_URL" "$GOOGLE_OAUTH_CLIENT_ID"
      identitytoolkit_request POST \
        "${ITK_GOOGLE_IDP_COLLECTION_URL}?idpId=google.com" \
        "$idp_payload_file"
      if [ "$ITK_HTTP_STATUS" != "200" ]; then
        die "Failed to create Identity Platform Google provider (HTTP ${ITK_HTTP_STATUS}): $(extract_api_error "$ITK_BODY_FILE")"
      fi
    else
      die "Failed to inspect Identity Platform Google provider (HTTP ${ITK_HTTP_STATUS}): $(extract_api_error "$ITK_BODY_FILE")"
    fi
  fi

  service_host="$(
    SERVICE_URL_ARG="$service_url" \
    node -e '
      const u = new URL(process.env.SERVICE_URL_ARG);
      if (!u.hostname) process.exit(1);
      process.stdout.write(u.hostname);
    '
  )"

  domains_payload_file="$(mktemp)"
  chmod 600 "$domains_payload_file"
  TEMP_FILES+=("$domains_payload_file")

  domains_changed="$(
    GCP_PROJECT_ID_ARG="$GCP_PROJECT_ID" \
    SERVICE_HOST_ARG="$service_host" \
    DOMAINS_OUT_FILE="$domains_payload_file" \
    node -e '
      const fs = require("node:fs");
      const raw = fs.readFileSync(0, "utf8").trim();
      const cfg = raw ? JSON.parse(raw) : {};
      const existing = Array.isArray(cfg.authorizedDomains)
        ? cfg.authorizedDomains.filter((d) => typeof d === "string" && d.length > 0)
        : [];
      const required = [
        "localhost",
        process.env.GCP_PROJECT_ID_ARG + ".firebaseapp.com",
        process.env.GCP_PROJECT_ID_ARG + ".web.app",
        process.env.SERVICE_HOST_ARG
      ];
      const merged = [...existing];
      let changed = false;
      for (const domain of required) {
        if (!merged.includes(domain)) {
          merged.push(domain);
          changed = true;
        }
      }
      fs.writeFileSync(
        process.env.DOMAINS_OUT_FILE,
        JSON.stringify({ authorizedDomains: merged })
      );
      process.stdout.write(changed ? "1" : "0");
    ' < "$config_snapshot_file"
  )"

  if [ "$domains_changed" = "1" ]; then
    printf '+ PATCH %s?updateMask=authorizedDomains (ensuring %s and localhost)\n' \
      "$ITK_CONFIG_URL" "$service_host"
    identitytoolkit_request PATCH \
      "${ITK_CONFIG_URL}?updateMask=authorizedDomains" \
      "$domains_payload_file"
    if [ "$ITK_HTTP_STATUS" != "200" ]; then
      die "Failed to update Identity Platform authorized domains (HTTP ${ITK_HTTP_STATUS}): $(extract_api_error "$ITK_BODY_FILE")"
    fi
  else
    printf 'Identity Platform authorized domains already include %s and localhost.\n' "$service_host"
  fi
fi

# 8. Ensure Cloud Storage backup bucket with lifecycle deletion rule and scheduler export IAM.
step "8/10 Ensuring Cloud Storage backup bucket gs://${BACKUP_BUCKET} (${BACKUP_RETENTION_DAYS}-day retention)"
LIFECYCLE_FILE="$(mktemp)"
TEMP_FILES+=("$LIFECYCLE_FILE")
cat <<EOF > "$LIFECYCLE_FILE"
{
  "rule": [
    {
      "action": {
        "type": "Delete"
      },
      "condition": {
        "age": ${BACKUP_RETENTION_DAYS}
      }
    }
  ]
}
EOF

if [ "$DRY_RUN" = "1" ]; then
  run_cmd gcloud storage buckets create "gs://${BACKUP_BUCKET}" \
    "--project=${GCP_PROJECT_ID}" \
    "--location=${GCP_REGION}" \
    "--default-storage-class=STANDARD" \
    "--uniform-bucket-level-access" \
    "--public-access-prevention"
  run_cmd gcloud storage buckets update "gs://${BACKUP_BUCKET}" \
    "--project=${GCP_PROJECT_ID}" \
    "--uniform-bucket-level-access" \
    "--public-access-prevention" \
    "--lifecycle-file=${LIFECYCLE_FILE}"
else
  if existing_bucket_location="$(gcloud storage buckets describe "gs://${BACKUP_BUCKET}" \
    "--project=${GCP_PROJECT_ID}" \
    "--format=value(location)" 2>/dev/null)"; then
    printf 'Backup bucket gs://%s already exists in %s.\n' "$BACKUP_BUCKET" "$existing_bucket_location"
    normalized_bucket_location="$(printf '%s' "$existing_bucket_location" | tr '[:upper:]' '[:lower:]')"
    if [ -n "$normalized_bucket_location" ] && [ "$normalized_bucket_location" != "$GCP_REGION" ]; then
      warn "Existing backup bucket gs://${BACKUP_BUCKET} is in '${existing_bucket_location}', not '${GCP_REGION}'. Bucket location cannot be changed after creation."
    fi
  else
    run_cmd gcloud storage buckets create "gs://${BACKUP_BUCKET}" \
      "--project=${GCP_PROJECT_ID}" \
      "--location=${GCP_REGION}" \
      "--default-storage-class=STANDARD" \
      "--uniform-bucket-level-access" \
      "--public-access-prevention" \
      "--quiet"
  fi
  run_cmd gcloud storage buckets update "gs://${BACKUP_BUCKET}" \
    "--project=${GCP_PROJECT_ID}" \
    "--uniform-bucket-level-access" \
    "--public-access-prevention" \
    "--lifecycle-file=${LIFECYCLE_FILE}" \
    "--quiet"
fi

# Grant the scheduler service account bucket-scoped object admin for Firestore exports.
# Because the backup bucket lives in the same GCP project as Firestore, the Google-managed
# Firestore service agent (roles/firestore.serviceAgent) already has same-project bucket access.
run_cmd gcloud storage buckets add-iam-policy-binding "gs://${BACKUP_BUCKET}" \
  "--member=serviceAccount:${SCHEDULER_SA_EMAIL}" \
  "--role=roles/storage.objectAdmin" \
  "--condition=None" \
  "--project=${GCP_PROJECT_ID}" \
  "--quiet"

# 9. Ensure Cloud Scheduler jobs (2 of 3 free jobs: hourly tick and nightly Firestore export).
step "9/10 Ensuring Cloud Scheduler jobs (${TICK_JOB_NAME} and ${BACKUP_JOB_NAME})"
FIRESTORE_EXPORT_URI="https://firestore.googleapis.com/v1/projects/${GCP_PROJECT_ID}/databases/(default):exportDocuments"
FIRESTORE_EXPORT_BODY="{\"outputUriPrefix\":\"gs://${BACKUP_BUCKET}/nightly\"}"

if [ "$DRY_RUN" = "1" ]; then
  tick_uri="https://<cloud-run-hostname>/internal/tick"
else
  tick_uri="${service_url}/internal/tick"
fi
tick_audience="${TICK_AUDIENCE:-${tick_uri}}"

if [ "$DRY_RUN" = "1" ]; then
  run_cmd gcloud scheduler jobs create http "$TICK_JOB_NAME" \
    "--location=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" \
    "--schedule=0 * * * *" \
    "--time-zone=${TZ_DEFAULT}" \
    "--uri=${tick_uri}" \
    "--http-method=POST" \
    "--oidc-service-account-email=${SCHEDULER_SA_EMAIL}" \
    "--oidc-token-audience=${tick_audience}" \
    "--attempt-deadline=60s" \
    "--max-retry-attempts=3" \
    "--description=Hourly ChoreDojo day rollover tick"

  run_cmd gcloud scheduler jobs create http "$BACKUP_JOB_NAME" \
    "--location=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" \
    "--schedule=0 3 * * *" \
    "--time-zone=${TZ_DEFAULT}" \
    "--uri=${FIRESTORE_EXPORT_URI}" \
    "--http-method=POST" \
    "--headers=Content-Type=application/json" \
    "--message-body=${FIRESTORE_EXPORT_BODY}" \
    "--oauth-service-account-email=${SCHEDULER_SA_EMAIL}" \
    "--oauth-token-scope=https://www.googleapis.com/auth/cloud-platform" \
    "--attempt-deadline=60s" \
    "--max-retry-attempts=3" \
    "--description=Nightly Firestore export to Cloud Storage backup bucket"
else
  if gcloud scheduler jobs describe "$TICK_JOB_NAME" \
    "--location=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" >/dev/null 2>&1; then
    printf 'Updating existing Cloud Scheduler job %s.\n' "$TICK_JOB_NAME"
    run_cmd gcloud scheduler jobs update http "$TICK_JOB_NAME" \
      "--location=${GCP_REGION}" \
      "--project=${GCP_PROJECT_ID}" \
      "--schedule=0 * * * *" \
      "--time-zone=${TZ_DEFAULT}" \
      "--uri=${tick_uri}" \
      "--http-method=POST" \
      "--oidc-service-account-email=${SCHEDULER_SA_EMAIL}" \
      "--oidc-token-audience=${tick_audience}" \
      "--attempt-deadline=60s" \
      "--max-retry-attempts=3" \
      "--description=Hourly ChoreDojo day rollover tick" \
      "--quiet"
  else
    run_cmd gcloud scheduler jobs create http "$TICK_JOB_NAME" \
      "--location=${GCP_REGION}" \
      "--project=${GCP_PROJECT_ID}" \
      "--schedule=0 * * * *" \
      "--time-zone=${TZ_DEFAULT}" \
      "--uri=${tick_uri}" \
      "--http-method=POST" \
      "--oidc-service-account-email=${SCHEDULER_SA_EMAIL}" \
      "--oidc-token-audience=${tick_audience}" \
      "--attempt-deadline=60s" \
      "--max-retry-attempts=3" \
      "--description=Hourly ChoreDojo day rollover tick" \
      "--quiet"
  fi

  if gcloud scheduler jobs describe "$BACKUP_JOB_NAME" \
    "--location=${GCP_REGION}" \
    "--project=${GCP_PROJECT_ID}" >/dev/null 2>&1; then
    printf 'Updating existing Cloud Scheduler job %s.\n' "$BACKUP_JOB_NAME"
    run_cmd gcloud scheduler jobs update http "$BACKUP_JOB_NAME" \
      "--location=${GCP_REGION}" \
      "--project=${GCP_PROJECT_ID}" \
      "--schedule=0 3 * * *" \
      "--time-zone=${TZ_DEFAULT}" \
      "--uri=${FIRESTORE_EXPORT_URI}" \
      "--http-method=POST" \
      "--update-headers=Content-Type=application/json" \
      "--message-body=${FIRESTORE_EXPORT_BODY}" \
      "--oauth-service-account-email=${SCHEDULER_SA_EMAIL}" \
      "--oauth-token-scope=https://www.googleapis.com/auth/cloud-platform" \
      "--attempt-deadline=60s" \
      "--max-retry-attempts=3" \
      "--description=Nightly Firestore export to Cloud Storage backup bucket" \
      "--quiet"
  else
    run_cmd gcloud scheduler jobs create http "$BACKUP_JOB_NAME" \
      "--location=${GCP_REGION}" \
      "--project=${GCP_PROJECT_ID}" \
      "--schedule=0 3 * * *" \
      "--time-zone=${TZ_DEFAULT}" \
      "--uri=${FIRESTORE_EXPORT_URI}" \
      "--http-method=POST" \
      "--headers=Content-Type=application/json" \
      "--message-body=${FIRESTORE_EXPORT_BODY}" \
      "--oauth-service-account-email=${SCHEDULER_SA_EMAIL}" \
      "--oauth-token-scope=https://www.googleapis.com/auth/cloud-platform" \
      "--attempt-deadline=60s" \
      "--max-retry-attempts=3" \
      "--description=Nightly Firestore export to Cloud Storage backup bucket" \
      "--quiet"
  fi
fi

# 10. Ensure optional monthly USD budget alert exists when BILLING_ACCOUNT_ID is set.
step "10/10 Monthly USD budget alert"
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
  printf 'Dry run succeeded. Run without --dry-run to deploy and check <service-url>/healthz.\n'
else
  printf 'App URL:       %s\n' "$service_url"
  printf 'Health URL:    %s/healthz\n' "$service_url"
  printf 'Backup bucket: gs://%s (%s-day retention)\n' "$BACKUP_BUCKET" "$BACKUP_RETENTION_DAYS"
  printf 'Scheduler:     %s (hourly tick), %s (nightly 03:00 %s export)\n' \
    "$TICK_JOB_NAME" "$BACKUP_JOB_NAME" "$TZ_DEFAULT"
  if [ -n "$GOOGLE_OAUTH_CLIENT_ID" ]; then
    printf 'OAuth redirect URIs (configure in Google Cloud Console):\n'
    printf '  - https://%s.firebaseapp.com/__/auth/handler\n' "$GCP_PROJECT_ID"
    printf '  - %s/__/auth/handler\n' "$service_url"
  fi
fi
