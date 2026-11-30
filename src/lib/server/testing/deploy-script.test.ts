import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const DEPLOY_SCRIPT = path.join(REPO_ROOT, 'scripts', 'deploy.sh');

const CONFIG_ENV_KEYS = [
  'GCP_PROJECT_ID',
  'GCP_REGION',
  'SERVICE_NAME',
  'APP_VERSION',
  'IMAGE_REPOSITORY',
  'IMAGE',
  'PARENT_EMAILS',
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'TZ_DEFAULT',
  'BILLING_ACCOUNT_ID',
  'MONTHLY_BUDGET_USD',
  'DRY_RUN',
  'ENV_FILE'
] as const;

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'choredojo-deploy-test-'));
  tempDirs.push(dir);
  return dir;
}

function buildCleanEnv(extraEnv: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of CONFIG_ENV_KEYS) {
    delete env[key];
  }
  return { ...env, ...extraEnv };
}

function runDeploy(options: {
  args?: string[];
  envContent?: string;
  envFilePath?: string;
  extraEnv?: Record<string, string>;
}) {
  const args = options.args ?? ['--dry-run'];
  let envFile = options.envFilePath;

  if (options.envContent !== undefined) {
    const dir = createTempDir();
    envFile = path.join(dir, '.env');
    writeFileSync(envFile, options.envContent, 'utf8');
  }

  const extraEnv: Record<string, string> = { ...(options.extraEnv ?? {}) };
  if (envFile !== undefined) {
    extraEnv.ENV_FILE = envFile;
  }

  const result = spawnSync(DEPLOY_SCRIPT, args, {
    cwd: REPO_ROOT,
    env: buildCleanEnv(extraEnv),
    encoding: 'utf8'
  });

  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? ''
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('scripts/deploy.sh --dry-run', () => {
  it('plans all Phase 0 and Phase 1 GCP commands with valid minimal config', () => {
    const res = runDeploy({
      envContent: 'GCP_PROJECT_ID=my-family-dojo\n'
    });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain('gcloud services enable');
    for (const api of [
      'serviceusage.googleapis.com',
      'artifactregistry.googleapis.com',
      'billingbudgets.googleapis.com',
      'cloudresourcemanager.googleapis.com',
      'firebase.googleapis.com',
      'firebaserules.googleapis.com',
      'firestore.googleapis.com',
      'iam.googleapis.com',
      'identitytoolkit.googleapis.com',
      'run.googleapis.com'
    ]) {
      expect(res.stdout).toContain(api);
    }

    expect(res.stdout).toContain('gcloud firestore databases create');
    expect(res.stdout).toContain('--location=us-west1');
    expect(res.stdout).toContain('--type=firestore-native');
    expect(res.stdout).toContain('--delete-protection');

    expect(res.stdout).toContain('npx firebase projects:addfirebase my-family-dojo');
    expect(res.stdout).toContain(
      'npx firebase deploy --only firestore:rules --project my-family-dojo'
    );
    expect(res.stdout).toContain(
      'npx firebase apps:create WEB choredojo-web --project my-family-dojo'
    );
    expect(res.stdout).toContain('npx firebase apps:sdkconfig WEB');

    expect(res.stdout).toContain('gcloud artifacts repositories create choredojo-ghcr');
    expect(res.stdout).toContain('--mode=remote-repository');
    expect(res.stdout).toContain('--repository-format=docker');
    expect(res.stdout).toContain('--remote-docker-repo=https://ghcr.io');
    expect(res.stdout).toContain(
      'gcloud artifacts repositories set-cleanup-policies choredojo-ghcr'
    );
    expect(res.stdout).toContain('--no-dry-run');

    expect(res.stdout).toContain('gcloud iam service-accounts create choredojo-runtime');
    expect(res.stdout).toContain('gcloud projects add-iam-policy-binding my-family-dojo');
    expect(res.stdout).toContain(
      '--member=serviceAccount:choredojo-runtime@my-family-dojo.iam.gserviceaccount.com'
    );
    expect(res.stdout).toContain('--role=roles/datastore.user');

    expect(res.stdout).toContain('gcloud run deploy choredojo');
    expect(res.stdout).toContain('--region=us-west1');
    expect(res.stdout).toContain(
      '--image=us-west1-docker.pkg.dev/my-family-dojo/choredojo-ghcr/jtdelia/choredojo:v0.0.1'
    );
    expect(res.stdout).toContain(
      '--service-account=choredojo-runtime@my-family-dojo.iam.gserviceaccount.com'
    );
    expect(res.stdout).toContain('--memory=512Mi');
    expect(res.stdout).toContain('--cpu=1');
    expect(res.stdout).toContain('--min-instances=0');
    expect(res.stdout).toContain('--max-instances=2');
    expect(res.stdout).toContain('--cpu-throttling');
    expect(res.stdout).toContain('--cpu-boost');
    expect(res.stdout).toContain('--port=8080');
    expect(res.stdout).toContain('--allow-unauthenticated');
    expect(res.stdout).toContain(
      '--startup-probe=httpGet.path=/healthz,httpGet.port=8080,initialDelaySeconds=0,periodSeconds=10,timeoutSeconds=5,failureThreshold=3'
    );
    expect(res.stdout).toContain('TZ_DEFAULT=UTC');
    expect(res.stdout).toContain('PUBLIC_FIREBASE_API_KEY=<firebase-api-key>');
    expect(res.stdout).toContain('PUBLIC_FIREBASE_AUTH_DOMAIN=my-family-dojo.firebaseapp.com');
    expect(res.stdout).toContain('PUBLIC_FIREBASE_PROJECT_ID=my-family-dojo');
    expect(res.stdout).toContain('PUBLIC_FIREBASE_APP_ID=<firebase-app-id>');

    expect(res.stdout).toContain(
      'https://identitytoolkit.googleapis.com/v2/projects/my-family-dojo/identityPlatform:initializeAuth'
    );
    expect(res.stdout).toContain('Skipping Identity Platform Google provider configuration');
    expect(res.stdout).toContain(
      'https://identitytoolkit.googleapis.com/admin/v2/projects/my-family-dojo/config?updateMask=authorizedDomains'
    );
    expect(res.stdout).toContain('localhost');
    expect(res.stdout).toContain('<cloud-run-hostname>');

    expect(res.stdout).not.toContain('gcloud billing budgets create');
    expect(res.stdout).toContain('/healthz');
  });

  it('supports DRY_RUN=1 without the --dry-run flag', () => {
    const res = runDeploy({
      args: [],
      envContent: 'GCP_PROJECT_ID=my-family-dojo\n',
      extraEnv: { DRY_RUN: '1' }
    });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain('gcloud run deploy choredojo');
  });

  it('parses .env.example cleanly with GCP_PROJECT_ID override and documents Phase 1 auth variables', () => {
    const envExamplePath = path.join(REPO_ROOT, '.env.example');
    const envExample = readFileSync(envExamplePath, 'utf8');

    expect(envExample).toContain('PARENT_EMAILS=');
    expect(envExample).toContain('GOOGLE_OAUTH_CLIENT_ID=');
    expect(envExample).toContain('GOOGLE_OAUTH_CLIENT_SECRET=');

    const res = runDeploy({
      envFilePath: envExamplePath,
      extraEnv: { GCP_PROJECT_ID: 'my-family-dojo' }
    });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain('gcloud run deploy choredojo');
  });

  it('uses IMAGE override when provided', () => {
    const customImage = 'us-west1-docker.pkg.dev/my-family-dojo/dev/choredojo:dev-123';
    const res = runDeploy({
      envContent: [
        'GCP_PROJECT_ID=my-family-dojo',
        'APP_VERSION=v0.0.1',
        `IMAGE=${customImage}`
      ].join('\n')
    });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain(`--image=${customImage}`);
    expect(res.stdout).not.toContain('choredojo-ghcr/jtdelia/choredojo:v0.0.1');
  });

  it('preserves comma-separated PARENT_EMAILS and Firebase config safely without delimiter collisions', () => {
    const res = runDeploy({
      envContent: [
        'GCP_PROJECT_ID=my-family-dojo',
        'TZ_DEFAULT=America/Los_Angeles',
        'PARENT_EMAILS="parent1@example.com, parent2@example.com"'
      ].join('\n')
    });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain(
      '--set-env-vars=^|^NODE_ENV=production|GOOGLE_CLOUD_PROJECT=my-family-dojo|PARENT_EMAILS=parent1@example.com,parent2@example.com|TZ_DEFAULT=America/Los_Angeles|PUBLIC_FIREBASE_API_KEY=<firebase-api-key>|PUBLIC_FIREBASE_AUTH_DOMAIN=my-family-dojo.firebaseapp.com|PUBLIC_FIREBASE_PROJECT_ID=my-family-dojo|PUBLIC_FIREBASE_APP_ID=<firebase-app-id>'
    );
  });

  it('plans Identity Platform Google provider when OAuth creds are set and never leaks GOOGLE_OAUTH_CLIENT_SECRET', () => {
    const fakeSecret = 'super-secret-oauth-value-do-not-leak';
    const res = runDeploy({
      envContent: [
        'GCP_PROJECT_ID=my-family-dojo',
        'PARENT_EMAILS=parent1@example.com',
        'GOOGLE_OAUTH_CLIENT_ID=1234567890-abcdef.apps.googleusercontent.com',
        `GOOGLE_OAUTH_CLIENT_SECRET=${fakeSecret}`
      ].join('\n')
    });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain(
      'POST https://identitytoolkit.googleapis.com/admin/v2/projects/my-family-dojo/defaultSupportedIdpConfigs?idpId=google.com'
    );
    expect(res.stdout).toContain(
      'PATCH https://identitytoolkit.googleapis.com/admin/v2/projects/my-family-dojo/defaultSupportedIdpConfigs/google.com?updateMask=enabled,clientId,clientSecret'
    );
    expect(res.stdout).toContain('1234567890-abcdef.apps.googleusercontent.com');
    expect(res.stdout).toContain('<redacted>');
    expect(res.stdout).not.toContain(fakeSecret);
    expect(res.stderr).not.toContain(fakeSecret);
    expect(res.stdout).not.toContain('GOOGLE_OAUTH_CLIENT_SECRET=');
    expect(res.stdout).not.toContain('GOOGLE_OAUTH_CLIENT_ID=');
  });

  it('plans monthly USD budget alert using numeric project number when BILLING_ACCOUNT_ID is set', () => {
    const res = runDeploy({
      envContent: [
        'GCP_PROJECT_ID=my-family-dojo',
        'BILLING_ACCOUNT_ID=012345-6789AB-CDEF01',
        'MONTHLY_BUDGET_USD=10'
      ].join('\n')
    });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain(
      "gcloud projects describe my-family-dojo '--format=value(projectNumber)'"
    );
    expect(res.stdout).toContain('gcloud billing budgets create');
    expect(res.stdout).toContain('--billing-account=012345-6789AB-CDEF01');
    expect(res.stdout).toContain('--display-name=choredojo monthly budget');
    expect(res.stdout).toContain('--budget-amount=10USD');
    expect(res.stdout).toContain('--calendar-period=month');
    expect(res.stdout).toContain("'--filter-projects=projects/<project-number>'");
    expect(res.stdout).toContain('--threshold-rule=percent=0.5,basis=current-spend');
    expect(res.stdout).toContain('--threshold-rule=percent=0.9,basis=current-spend');
    expect(res.stdout).toContain('--threshold-rule=percent=1.0,basis=current-spend');
    expect(res.stdout).toContain('--threshold-rule=percent=1.0,basis=forecasted-spend');
  });

  it('allows already-exported environment variables to override .env values', () => {
    const res = runDeploy({
      envContent: [
        'GCP_PROJECT_ID=my-family-dojo',
        'APP_VERSION=v0.0.1',
        'TZ_DEFAULT=America/New_York',
        'GOOGLE_OAUTH_CLIENT_ID=111-from-file.apps.googleusercontent.com',
        'GOOGLE_OAUTH_CLIENT_SECRET=file-secret'
      ].join('\n'),
      extraEnv: {
        APP_VERSION: 'v0.0.2',
        TZ_DEFAULT: 'America/Chicago',
        GOOGLE_OAUTH_CLIENT_ID: '222-from-env.apps.googleusercontent.com',
        GOOGLE_OAUTH_CLIENT_SECRET: 'env-secret'
      }
    });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain('jtdelia/choredojo:v0.0.2');
    expect(res.stdout).toContain('TZ_DEFAULT=America/Chicago');
    expect(res.stdout).toContain('222-from-env.apps.googleusercontent.com');
    expect(res.stdout).not.toContain('111-from-file.apps.googleusercontent.com');
    expect(res.stdout).not.toContain('env-secret');
    expect(res.stdout).not.toContain('file-secret');
  });

  it('fails when ENV_FILE does not exist', () => {
    const dir = createTempDir();
    const res = runDeploy({
      envFilePath: path.join(dir, 'does-not-exist.env')
    });

    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/not found/i);
  });

  it('fails when GCP_PROJECT_ID is missing or left as the example placeholder', () => {
    const missing = runDeploy({
      envContent: 'GCP_REGION=us-west1\n'
    });
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toMatch(/GCP_PROJECT_ID/);

    const placeholder = runDeploy({
      envContent: 'GCP_PROJECT_ID=your-gcp-project-id\n'
    });
    expect(placeholder.status).not.toBe(0);
    expect(placeholder.stderr).toMatch(/GCP_PROJECT_ID/);
  });

  it.each([
    ['invalid project ID (uppercase)', 'GCP_PROJECT_ID=MyProject123\n', /GCP_PROJECT_ID/],
    ['invalid project ID (too short)', 'GCP_PROJECT_ID=short\n', /GCP_PROJECT_ID/],
    ['invalid region', 'GCP_PROJECT_ID=my-family-dojo\nGCP_REGION=us-west\n', /GCP_REGION/],
    [
      'invalid service name',
      'GCP_PROJECT_ID=my-family-dojo\nSERVICE_NAME=Bad_Name\n',
      /SERVICE_NAME/
    ],
    [
      'invalid app version',
      'GCP_PROJECT_ID=my-family-dojo\nAPP_VERSION=v0.0.1 bad\n',
      /APP_VERSION/
    ],
    [
      'invalid image repository',
      'GCP_PROJECT_ID=my-family-dojo\nIMAGE_REPOSITORY=UpperCase/Repo\n',
      /IMAGE_REPOSITORY/
    ],
    [
      'invalid image override',
      'GCP_PROJECT_ID=my-family-dojo\nIMAGE=us-west1-docker.pkg.dev/a/b;rm\n',
      /IMAGE/
    ],
    [
      'invalid parent email',
      'GCP_PROJECT_ID=my-family-dojo\nPARENT_EMAILS=not-an-email\n',
      /PARENT_EMAILS/
    ],
    [
      'trailing comma in parent emails',
      'GCP_PROJECT_ID=my-family-dojo\nPARENT_EMAILS=parent1@example.com,\n',
      /PARENT_EMAILS/
    ],
    [
      'colon in parent email',
      'GCP_PROJECT_ID=my-family-dojo\nPARENT_EMAILS=bad:user@example.com\n',
      /PARENT_EMAILS/
    ],
    [
      'invalid timezone',
      'GCP_PROJECT_ID=my-family-dojo\nTZ_DEFAULT=America/Los Angeles\n',
      /TZ_DEFAULT/
    ],
    [
      'invalid billing account ID',
      'GCP_PROJECT_ID=my-family-dojo\nBILLING_ACCOUNT_ID=NOT-A-BILLING-ID\n',
      /BILLING_ACCOUNT_ID/
    ],
    [
      'zero monthly budget',
      'GCP_PROJECT_ID=my-family-dojo\nMONTHLY_BUDGET_USD=0\n',
      /MONTHLY_BUDGET_USD/
    ],
    [
      'non-integer monthly budget',
      'GCP_PROJECT_ID=my-family-dojo\nMONTHLY_BUDGET_USD=5.5\n',
      /MONTHLY_BUDGET_USD/
    ],
    [
      'GOOGLE_OAUTH_CLIENT_ID without GOOGLE_OAUTH_CLIENT_SECRET',
      'GCP_PROJECT_ID=my-family-dojo\nGOOGLE_OAUTH_CLIENT_ID=12345-abc.apps.googleusercontent.com\n',
      /GOOGLE_OAUTH_CLIENT_SECRET/
    ],
    [
      'GOOGLE_OAUTH_CLIENT_SECRET without GOOGLE_OAUTH_CLIENT_ID',
      'GCP_PROJECT_ID=my-family-dojo\nGOOGLE_OAUTH_CLIENT_SECRET=test-oauth-secret-value\n',
      /GOOGLE_OAUTH_CLIENT_ID/
    ],
    [
      'placeholder GOOGLE_OAUTH_CLIENT_ID',
      [
        'GCP_PROJECT_ID=my-family-dojo',
        'GOOGLE_OAUTH_CLIENT_ID=your-google-oauth-client-id.apps.googleusercontent.com',
        'GOOGLE_OAUTH_CLIENT_SECRET=test-oauth-secret-value'
      ].join('\n'),
      /GOOGLE_OAUTH_CLIENT_ID/
    ],
    [
      'placeholder GOOGLE_OAUTH_CLIENT_SECRET',
      [
        'GCP_PROJECT_ID=my-family-dojo',
        'GOOGLE_OAUTH_CLIENT_ID=12345-abc.apps.googleusercontent.com',
        'GOOGLE_OAUTH_CLIENT_SECRET=your-google-oauth-client-secret'
      ].join('\n'),
      /GOOGLE_OAUTH_CLIENT_SECRET/
    ],
    [
      'invalid GOOGLE_OAUTH_CLIENT_ID format',
      [
        'GCP_PROJECT_ID=my-family-dojo',
        'GOOGLE_OAUTH_CLIENT_ID=not-a-google-client-id',
        'GOOGLE_OAUTH_CLIENT_SECRET=test-oauth-secret-value'
      ].join('\n'),
      /GOOGLE_OAUTH_CLIENT_ID/
    ],
    [
      'whitespace in GOOGLE_OAUTH_CLIENT_SECRET',
      [
        'GCP_PROJECT_ID=my-family-dojo',
        'GOOGLE_OAUTH_CLIENT_ID=12345-abc.apps.googleusercontent.com',
        'GOOGLE_OAUTH_CLIENT_SECRET="secret with spaces"'
      ].join('\n'),
      /GOOGLE_OAUTH_CLIENT_SECRET/
    ],
    ['malformed .env line', 'GCP_PROJECT_ID=my-family-dojo\nNOT_A_KEY_VALUE_LINE\n', /malformed/i]
  ])('rejects %s', (_label, envContent, errorPattern) => {
    const res = runDeploy({ envContent });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(errorPattern);
  });

  it('does NOT execute shell metacharacters or command substitutions in .env', () => {
    const dir = createTempDir();
    const marker1 = path.join(dir, 'pwned-subst');
    const marker2 = path.join(dir, 'pwned-backtick');
    const marker3 = path.join(dir, 'pwned-unknown');

    const maliciousInvalid = runDeploy({
      envContent: [
        `GCP_PROJECT_ID=$(touch "${marker1}")`,
        `APP_VERSION=\`touch "${marker2}"\``,
        `UNRELATED_VAR=$(touch "${marker3}")`
      ].join('\n')
    });

    expect(maliciousInvalid.status).not.toBe(0);
    expect(existsSync(marker1)).toBe(false);
    expect(existsSync(marker2)).toBe(false);
    expect(existsSync(marker3)).toBe(false);

    const maliciousUnknownWithValid = runDeploy({
      envContent: ['GCP_PROJECT_ID=my-family-dojo', `UNRELATED_VAR=$(touch "${marker3}")`].join(
        '\n'
      )
    });

    expect(maliciousUnknownWithValid.status, maliciousUnknownWithValid.stderr).toBe(0);
    expect(existsSync(marker3)).toBe(false);
  });
});

interface MockCliOptions {
  envLines?: string[];
  budgetsListJson?: string;
  failBudgetList?: boolean;
  firebaseProjectsJson?: string;
  firebaseWebAppsJson?: string;
  firebaseCreateAppJson?: string;
  firebaseSdkConfigJson?: string;
  serviceUrl?: string;
  itkConfigInitiallyMissing?: boolean;
  itkExistingAuthorizedDomains?: string[];
  itkGoogleIdpExists?: boolean;
  itkGoogleIdpStatusError?: number;
  itkGoogleIdpErrorMessage?: string;
}

interface CurlLogEntry {
  method: string;
  url: string;
  argv: string;
  body: string;
}

function runWithMockCli(options: MockCliOptions = {}) {
  const dir = createTempDir();
  const fakeBin = mkdtempSync(path.join(dir, 'bin-'));
  const gcloudLogFile = path.join(dir, 'gcloud.log');
  const npxLogFile = path.join(dir, 'npx.log');
  const curlLogFile = path.join(dir, 'curl.jsonl');
  const stateFile = path.join(dir, 'itk-initialized.flag');
  const budgetsJsonFile = path.join(dir, 'budgets.json');
  const projectsJsonFile = path.join(dir, 'projects.json');
  const webAppsJsonFile = path.join(dir, 'webapps.json');
  const createAppJsonFile = path.join(dir, 'create-app.json');
  const sdkConfigJsonFile = path.join(dir, 'sdkconfig.json');
  const itkConfigJsonFile = path.join(dir, 'itk-config.json');

  writeFileSync(budgetsJsonFile, options.budgetsListJson ?? '[]', 'utf8');
  writeFileSync(
    projectsJsonFile,
    options.firebaseProjectsJson ??
      JSON.stringify({ status: 'success', result: [{ projectId: 'my-family-dojo' }] }),
    'utf8'
  );
  writeFileSync(
    webAppsJsonFile,
    options.firebaseWebAppsJson ??
      JSON.stringify({
        status: 'success',
        result: [
          {
            appId: '1:123456789012:web:abcdef123456',
            displayName: 'choredojo-web',
            platform: 'WEB'
          }
        ]
      }),
    'utf8'
  );
  writeFileSync(
    createAppJsonFile,
    options.firebaseCreateAppJson ??
      JSON.stringify({
        status: 'success',
        result: {
          appId: '1:123456789012:web:abcdef123456',
          displayName: 'choredojo-web',
          platform: 'WEB'
        }
      }),
    'utf8'
  );
  writeFileSync(
    sdkConfigJsonFile,
    options.firebaseSdkConfigJson ??
      JSON.stringify({
        status: 'success',
        result: {
          fileName: 'firebase-js-config.json',
          sdkConfig: {
            apiKey: 'test-firebase-api-key',
            authDomain: 'my-family-dojo.firebaseapp.com',
            projectId: 'my-family-dojo',
            appId: '1:123456789012:web:abcdef123456'
          }
        }
      }),
    'utf8'
  );
  writeFileSync(
    itkConfigJsonFile,
    JSON.stringify({
      authorizedDomains: options.itkExistingAuthorizedDomains ?? [
        'localhost',
        'my-family-dojo.firebaseapp.com',
        'my-family-dojo.web.app'
      ]
    }),
    'utf8'
  );

  const envFile = path.join(dir, '.env');
  writeFileSync(
    envFile,
    (options.envLines ?? ['GCP_PROJECT_ID=my-family-dojo']).join('\n') + '\n',
    'utf8'
  );

  const serviceUrl = options.serviceUrl ?? 'https://choredojo-abc.a.run.app';

  const gcloudPath = path.join(fakeBin, 'gcloud');
  const npxPath = path.join(fakeBin, 'npx');
  const curlPath = path.join(fakeBin, 'curl');

  writeFileSync(
    gcloudPath,
    `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${gcloudLogFile}"
if [[ "$*" == "auth print-access-token" ]]; then
  printf 'fake-access-token\\n'
  exit 0
fi
if [[ "$*" == "projects describe my-family-dojo --format=value(projectNumber)" ]]; then
  printf '123456789012\\n'
  exit 0
fi
if [[ "$*" == *"billing budgets list"* ]]; then
  if [ "${options.failBudgetList ? '1' : '0'}" = "1" ]; then
    printf 'ERROR: permission denied\\n' >&2
    exit 1
  fi
  cat "${budgetsJsonFile}"
  exit 0
fi
if [[ "$*" == *"run services describe"* ]]; then
  printf '%s\\n' "${serviceUrl}"
  exit 0
fi
exit 0
`,
    'utf8'
  );
  chmodSync(gcloudPath, 0o755);

  writeFileSync(
    npxPath,
    `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${npxLogFile}"
if [[ "$*" == *"projects:list"* ]]; then
  cat "${projectsJsonFile}"
  exit 0
fi
if [[ "$*" == *"apps:list"* ]]; then
  cat "${webAppsJsonFile}"
  exit 0
fi
if [[ "$*" == *"apps:create"* ]]; then
  cat "${createAppJsonFile}"
  exit 0
fi
if [[ "$*" == *"apps:sdkconfig"* ]]; then
  cat "${sdkConfigJsonFile}"
  exit 0
fi
exit 0
`,
    'utf8'
  );
  chmodSync(npxPath, 0o755);

  writeFileSync(
    curlPath,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
let method = "GET";
let outFile = "";
let body = "";
let url = "";
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "-X") {
    method = args[++i];
  } else if (a === "-o") {
    outFile = args[++i];
  } else if (a === "--data-binary") {
    const val = args[++i];
    body = val.startsWith("@") ? fs.readFileSync(val.slice(1), "utf8") : val;
  } else if (a === "-K" || a === "-H" || a === "-w") {
    i++;
  } else if (a.startsWith("http://") || a.startsWith("https://")) {
    url = a;
  }
}

fs.appendFileSync(
  ${JSON.stringify(curlLogFile)},
  JSON.stringify({ method, url, argv: args.join(" "), body }) + "\\n"
);

const stateFile = ${JSON.stringify(stateFile)};
const configMissingInitially = ${options.itkConfigInitiallyMissing ? 'true' : 'false'};
const idpExists = ${options.itkGoogleIdpExists ? 'true' : 'false'};
const idpStatusError = ${options.itkGoogleIdpStatusError ?? 0};
const idpErrorMessage = ${JSON.stringify(options.itkGoogleIdpErrorMessage ?? 'Permission denied on Identity Platform')};

let status = 200;
let resp = "{}";

if (url.includes("identityPlatform:initializeAuth") && method === "POST") {
  fs.writeFileSync(stateFile, "1", "utf8");
  status = 200;
  resp = "{}";
} else if (url.includes("/config") && method === "GET") {
  if (configMissingInitially && !fs.existsSync(stateFile)) {
    status = 404;
    resp = JSON.stringify({ error: { message: "CONFIGURATION_NOT_FOUND" } });
  } else {
    status = 200;
    resp = fs.readFileSync(${JSON.stringify(itkConfigJsonFile)}, "utf8");
  }
} else if (url.includes("/config") && method === "PATCH") {
  status = 200;
  resp = body || "{}";
} else if (url.includes("/defaultSupportedIdpConfigs/google.com") && method === "GET") {
  if (idpStatusError) {
    status = idpStatusError;
    resp = JSON.stringify({ error: { message: idpErrorMessage } });
  } else if (idpExists) {
    status = 200;
    resp = JSON.stringify({ name: "projects/my-family-dojo/defaultSupportedIdpConfigs/google.com", enabled: true });
  } else {
    status = 404;
    resp = JSON.stringify({ error: { message: "IDP_NOT_FOUND" } });
  }
} else if (url.includes("/defaultSupportedIdpConfigs") && (method === "POST" || method === "PATCH")) {
  status = 200;
  resp = body || "{}";
}

if (outFile) {
  fs.writeFileSync(outFile, resp, "utf8");
}
process.stdout.write(String(status));
`,
    'utf8'
  );
  chmodSync(curlPath, 0o755);

  const res = runDeploy({
    args: ['--env-file', envFile],
    extraEnv: {
      PATH: `${fakeBin}${path.delimiter}${process.env.PATH ?? ''}`
    }
  });

  const gcloudLog = existsSync(gcloudLogFile) ? readFileSync(gcloudLogFile, 'utf8') : '';
  const npxLog = existsSync(npxLogFile) ? readFileSync(npxLogFile, 'utf8') : '';
  const curlLog: CurlLogEntry[] = existsSync(curlLogFile)
    ? readFileSync(curlLogFile, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as CurlLogEntry)
    : [];

  return { res, gcloudLog, npxLog, curlLog };
}

describe('scripts/deploy.sh live execution with mocked CLIs', () => {
  it('scopes budget lookup/update/create by numeric project number and fails on list error', () => {
    const budgetEnv = [
      'GCP_PROJECT_ID=my-family-dojo',
      'BILLING_ACCOUNT_ID=012345-6789AB-CDEF01',
      'MONTHLY_BUDGET_USD=7'
    ];

    // 1. Another project has the same display name -> must NOT overwrite it; must create with numeric project filter.
    const otherProjectBudget = JSON.stringify([
      {
        name: 'billingAccounts/012345-6789AB-CDEF01/budgets/other-id',
        displayName: 'choredojo monthly budget',
        budgetFilter: { projects: ['projects/999999999999'] }
      }
    ]);
    const created = runWithMockCli({
      envLines: budgetEnv,
      budgetsListJson: otherProjectBudget
    });
    expect(created.res.status, created.res.stderr).toBe(0);
    expect(created.gcloudLog).not.toContain('billing budgets update');
    expect(created.gcloudLog).toContain(
      'billing budgets create --billing-account=012345-6789AB-CDEF01 --display-name=choredojo monthly budget --budget-amount=7USD --calendar-period=month --filter-projects=projects/123456789012'
    );

    // 2. Exact match on display name AND numeric project filter -> updates in place with numeric project filter.
    const sameProjectBudget = JSON.stringify([
      {
        name: 'billingAccounts/012345-6789AB-CDEF01/budgets/other-id',
        displayName: 'choredojo monthly budget',
        budgetFilter: { projects: ['projects/999999999999'] }
      },
      {
        name: 'billingAccounts/012345-6789AB-CDEF01/budgets/mine-id',
        displayName: 'choredojo monthly budget',
        budgetFilter: { projects: ['projects/123456789012'] }
      }
    ]);
    const updated = runWithMockCli({
      envLines: budgetEnv,
      budgetsListJson: sameProjectBudget
    });
    expect(updated.res.status, updated.res.stderr).toBe(0);
    expect(updated.gcloudLog).not.toContain('billing budgets create');
    expect(updated.gcloudLog).toContain(
      'billing budgets update billingAccounts/012345-6789AB-CDEF01/budgets/mine-id --billing-account=012345-6789AB-CDEF01 --budget-amount=7USD --calendar-period=month --filter-projects=projects/123456789012 --quiet'
    );

    // 3. Budget list failure -> aborts non-zero and never creates a duplicate budget.
    const failed = runWithMockCli({
      envLines: budgetEnv,
      failBudgetList: true
    });
    expect(failed.res.status).not.toBe(0);
    expect(failed.gcloudLog).not.toContain('billing budgets create');
    expect(failed.gcloudLog).not.toContain('billing budgets update');
  });

  it('provisions Firebase, web app, Identity Platform Google provider, and authorized domains on a fresh project without leaking OAuth secret', () => {
    const fakeSecret = 'super-secret-oauth-client-value';
    const run = runWithMockCli({
      envLines: [
        'GCP_PROJECT_ID=my-family-dojo',
        'TZ_DEFAULT=America/Los_Angeles',
        'PARENT_EMAILS=parent1@example.com,parent2@example.com',
        'GOOGLE_OAUTH_CLIENT_ID=1234567890-abcdef.apps.googleusercontent.com',
        `GOOGLE_OAUTH_CLIENT_SECRET=${fakeSecret}`
      ],
      firebaseProjectsJson: JSON.stringify({ status: 'success', result: [] }),
      firebaseWebAppsJson: JSON.stringify({ status: 'success', result: [] }),
      itkConfigInitiallyMissing: true,
      itkExistingAuthorizedDomains: ['localhost', 'my-family-dojo.firebaseapp.com'],
      itkGoogleIdpExists: false,
      serviceUrl: 'https://choredojo-xyz123-uw.a.run.app'
    });

    expect(run.res.status, run.res.stderr).toBe(0);

    // Firebase project and web app created on fresh project.
    expect(run.npxLog).toContain('firebase projects:addfirebase my-family-dojo --non-interactive');
    expect(run.npxLog).toContain(
      'firebase deploy --only firestore:rules --project my-family-dojo --non-interactive'
    );
    expect(run.npxLog).toContain(
      'firebase apps:create WEB choredojo-web --project my-family-dojo --json --non-interactive'
    );
    expect(run.npxLog).toContain(
      'firebase apps:sdkconfig WEB 1:123456789012:web:abcdef123456 --project my-family-dojo --json'
    );

    // Cloud Run receives PUBLIC_FIREBASE_* env vars (including colons in appId) and NEVER the OAuth secret.
    expect(run.gcloudLog).toContain(
      '--set-env-vars=^|^NODE_ENV=production|GOOGLE_CLOUD_PROJECT=my-family-dojo|PARENT_EMAILS=parent1@example.com,parent2@example.com|TZ_DEFAULT=America/Los_Angeles|PUBLIC_FIREBASE_API_KEY=test-firebase-api-key|PUBLIC_FIREBASE_AUTH_DOMAIN=my-family-dojo.firebaseapp.com|PUBLIC_FIREBASE_PROJECT_ID=my-family-dojo|PUBLIC_FIREBASE_APP_ID=1:123456789012:web:abcdef123456'
    );
    expect(run.gcloudLog).not.toContain('GOOGLE_OAUTH_CLIENT_SECRET');
    expect(run.gcloudLog).not.toContain(fakeSecret);
    expect(run.npxLog).not.toContain(fakeSecret);
    expect(run.res.stdout).not.toContain(fakeSecret);
    expect(run.res.stderr).not.toContain(fakeSecret);

    // Secret must never be passed directly in curl argv (only inside temp payload file).
    for (const entry of run.curlLog) {
      expect(entry.argv).not.toContain(fakeSecret);
      expect(entry.argv).not.toContain('fake-access-token');
    }

    // Identity Platform initialized, Google IDP created via POST, and authorizedDomains patched.
    const initCall = run.curlLog.find(
      (c) => c.method === 'POST' && c.url.includes('identityPlatform:initializeAuth')
    );
    expect(initCall).toBeDefined();

    const createIdpCall = run.curlLog.find(
      (c) => c.method === 'POST' && c.url.includes('/defaultSupportedIdpConfigs?idpId=google.com')
    );
    expect(createIdpCall).toBeDefined();
    expect(JSON.parse(createIdpCall!.body)).toEqual({
      enabled: true,
      clientId: '1234567890-abcdef.apps.googleusercontent.com',
      clientSecret: fakeSecret
    });

    const patchDomainsCall = run.curlLog.find(
      (c) => c.method === 'PATCH' && c.url.includes('/config?updateMask=authorizedDomains')
    );
    expect(patchDomainsCall).toBeDefined();
    expect(JSON.parse(patchDomainsCall!.body)).toEqual({
      authorizedDomains: [
        'localhost',
        'my-family-dojo.firebaseapp.com',
        'my-family-dojo.web.app',
        'choredojo-xyz123-uw.a.run.app'
      ]
    });

    expect(run.res.stdout).toContain('https://my-family-dojo.firebaseapp.com/__/auth/handler');
    expect(run.res.stdout).toContain('https://choredojo-xyz123-uw.a.run.app/__/auth/handler');
  });

  it('updates idempotently when Firebase, web app, Google IDP, and authorized domains already exist (preserving custom domains)', () => {
    const fakeSecret = 'rotated-secret-value';

    // Run 1: existing custom domain present, run.app hostname not yet added -> preserves custom domain & patches Google IDP.
    const withCustomDomain = runWithMockCli({
      envLines: [
        'GCP_PROJECT_ID=my-family-dojo',
        'GOOGLE_OAUTH_CLIENT_ID=1234567890-abcdef.apps.googleusercontent.com',
        `GOOGLE_OAUTH_CLIENT_SECRET=${fakeSecret}`
      ],
      itkConfigInitiallyMissing: false,
      itkExistingAuthorizedDomains: [
        'localhost',
        'my-family-dojo.firebaseapp.com',
        'my-family-dojo.web.app',
        'chores.example.com'
      ],
      itkGoogleIdpExists: true,
      serviceUrl: 'https://choredojo-abc.a.run.app'
    });

    expect(withCustomDomain.res.status, withCustomDomain.res.stderr).toBe(0);
    expect(withCustomDomain.npxLog).not.toContain('projects:addfirebase');
    expect(withCustomDomain.npxLog).not.toContain('apps:create');
    expect(
      withCustomDomain.curlLog.some((c) => c.url.includes('identityPlatform:initializeAuth'))
    ).toBe(false);

    const patchIdpCall = withCustomDomain.curlLog.find(
      (c) =>
        c.method === 'PATCH' &&
        c.url.includes(
          '/defaultSupportedIdpConfigs/google.com?updateMask=enabled,clientId,clientSecret'
        )
    );
    expect(patchIdpCall).toBeDefined();
    expect(JSON.parse(patchIdpCall!.body)).toEqual({
      enabled: true,
      clientId: '1234567890-abcdef.apps.googleusercontent.com',
      clientSecret: fakeSecret
    });

    const patchDomainsCall = withCustomDomain.curlLog.find(
      (c) => c.method === 'PATCH' && c.url.includes('/config?updateMask=authorizedDomains')
    );
    expect(patchDomainsCall).toBeDefined();
    expect(JSON.parse(patchDomainsCall!.body)).toEqual({
      authorizedDomains: [
        'localhost',
        'my-family-dojo.firebaseapp.com',
        'my-family-dojo.web.app',
        'chores.example.com',
        'choredojo-abc.a.run.app'
      ]
    });

    // Run 2: all required domains already present -> skips redundant authorizedDomains PATCH.
    const alreadySynced = runWithMockCli({
      envLines: ['GCP_PROJECT_ID=my-family-dojo'],
      itkConfigInitiallyMissing: false,
      itkExistingAuthorizedDomains: [
        'localhost',
        'my-family-dojo.firebaseapp.com',
        'my-family-dojo.web.app',
        'choredojo-abc.a.run.app'
      ],
      serviceUrl: 'https://choredojo-abc.a.run.app'
    });

    expect(alreadySynced.res.status, alreadySynced.res.stderr).toBe(0);
    expect(alreadySynced.curlLog.some((c) => c.url.includes('/defaultSupportedIdpConfigs'))).toBe(
      false
    );
    expect(
      alreadySynced.curlLog.some((c) => c.method === 'PATCH' && c.url.includes('authorizedDomains'))
    ).toBe(false);
  });

  it('aborts cleanly on Identity Platform or Firebase SDK config errors without leaking secrets', () => {
    const fakeSecret = 'never-print-this-secret';

    const itkError = runWithMockCli({
      envLines: [
        'GCP_PROJECT_ID=my-family-dojo',
        'GOOGLE_OAUTH_CLIENT_ID=1234567890-abcdef.apps.googleusercontent.com',
        `GOOGLE_OAUTH_CLIENT_SECRET=${fakeSecret}`
      ],
      itkGoogleIdpStatusError: 403,
      itkGoogleIdpErrorMessage: `Rejected clientSecret=${fakeSecret}`
    });
    expect(itkError.res.status).not.toBe(0);
    expect(itkError.res.stderr).toContain('HTTP 403');
    expect(itkError.res.stderr).toContain('<redacted>');
    expect(itkError.res.stderr).not.toContain(fakeSecret);
    expect(itkError.res.stdout).not.toContain(fakeSecret);

    const badSdkConfig = runWithMockCli({
      envLines: ['GCP_PROJECT_ID=my-family-dojo'],
      firebaseSdkConfigJson: JSON.stringify({
        status: 'success',
        result: { sdkConfig: { projectId: 'my-family-dojo' } }
      })
    });
    expect(badSdkConfig.res.status).not.toBe(0);
    expect(badSdkConfig.res.stderr).toMatch(/apiKey/);
  });
});
