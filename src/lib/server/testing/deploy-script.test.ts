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
  it('plans all Phase 0 GCP commands with valid minimal config', () => {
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
      'firebaserules.googleapis.com',
      'firestore.googleapis.com',
      'iam.googleapis.com',
      'run.googleapis.com'
    ]) {
      expect(res.stdout).toContain(api);
    }

    expect(res.stdout).toContain('gcloud firestore databases create');
    expect(res.stdout).toContain('--location=us-west1');
    expect(res.stdout).toContain('--type=firestore-native');
    expect(res.stdout).toContain('--delete-protection');

    expect(res.stdout).toContain(
      'npx firebase deploy --only firestore:rules --project my-family-dojo'
    );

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

  it('preserves comma-separated PARENT_EMAILS safely without delimiter collisions', () => {
    const res = runDeploy({
      envContent: [
        'GCP_PROJECT_ID=my-family-dojo',
        'TZ_DEFAULT=America/Los_Angeles',
        'PARENT_EMAILS="parent1@example.com, parent2@example.com"'
      ].join('\n')
    });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain(
      '--set-env-vars=^:^NODE_ENV=production:GOOGLE_CLOUD_PROJECT=my-family-dojo:PARENT_EMAILS=parent1@example.com,parent2@example.com:TZ_DEFAULT=America/Los_Angeles'
    );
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
        'TZ_DEFAULT=America/New_York'
      ].join('\n'),
      extraEnv: {
        APP_VERSION: 'v0.0.2',
        TZ_DEFAULT: 'America/Chicago'
      }
    });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain('jtdelia/choredojo:v0.0.2');
    expect(res.stdout).toContain('TZ_DEFAULT=America/Chicago');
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

  it('scopes budget lookup/update/create by numeric project number and fails on list error', () => {
    function runWithMockGcloud(options: { budgetsListJson?: string; failBudgetList?: boolean }) {
      const dir = createTempDir();
      const fakeBin = mkdtempSync(path.join(dir, 'bin-'));
      const logFile = path.join(dir, 'gcloud.log');
      const budgetsJsonFile = path.join(dir, 'budgets.json');
      writeFileSync(budgetsJsonFile, options.budgetsListJson ?? '[]', 'utf8');

      const envFile = path.join(dir, '.env');
      writeFileSync(
        envFile,
        [
          'GCP_PROJECT_ID=my-family-dojo',
          'BILLING_ACCOUNT_ID=012345-6789AB-CDEF01',
          'MONTHLY_BUDGET_USD=7'
        ].join('\n'),
        'utf8'
      );

      const gcloudPath = path.join(fakeBin, 'gcloud');
      const npxPath = path.join(fakeBin, 'npx');

      writeFileSync(
        gcloudPath,
        `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${logFile}"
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
  printf 'https://choredojo-abc.a.run.app\\n'
  exit 0
fi
exit 0
`,
        'utf8'
      );
      chmodSync(gcloudPath, 0o755);

      writeFileSync(npxPath, '#!/usr/bin/env bash\nexit 0\n', 'utf8');
      chmodSync(npxPath, 0o755);

      const res = runDeploy({
        args: ['--env-file', envFile],
        extraEnv: {
          PATH: `${fakeBin}${path.delimiter}${process.env.PATH ?? ''}`
        }
      });

      const logged = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
      return { res, logged };
    }

    // 1. Another project has the same display name -> must NOT overwrite it; must create with numeric project filter.
    const otherProjectBudget = JSON.stringify([
      {
        name: 'billingAccounts/012345-6789AB-CDEF01/budgets/other-id',
        displayName: 'choredojo monthly budget',
        budgetFilter: { projects: ['projects/999999999999'] }
      }
    ]);
    const created = runWithMockGcloud({ budgetsListJson: otherProjectBudget });
    expect(created.res.status, created.res.stderr).toBe(0);
    expect(created.logged).not.toContain('billing budgets update');
    expect(created.logged).toContain(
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
    const updated = runWithMockGcloud({ budgetsListJson: sameProjectBudget });
    expect(updated.res.status, updated.res.stderr).toBe(0);
    expect(updated.logged).not.toContain('billing budgets create');
    expect(updated.logged).toContain(
      'billing budgets update billingAccounts/012345-6789AB-CDEF01/budgets/mine-id --billing-account=012345-6789AB-CDEF01 --budget-amount=7USD --calendar-period=month --filter-projects=projects/123456789012 --quiet'
    );

    // 3. Budget list failure -> aborts non-zero and never creates a duplicate budget.
    const failed = runWithMockGcloud({ failBudgetList: true });
    expect(failed.res.status).not.toBe(0);
    expect(failed.logged).not.toContain('billing budgets create');
    expect(failed.logged).not.toContain('billing budgets update');
  });
});
