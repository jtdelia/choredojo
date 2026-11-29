import { deleteApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export const DEFAULT_EMULATOR_PROJECT_ID = 'demo-choredojo';
const TEST_ADMIN_APP_NAME = 'choredojo-emulator-test';

export interface EmulatorConfig {
  projectId: string;
  firestoreHost: string;
  firestoreHostname: string;
  firestorePort: number;
  authHost: string;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function parseLoopbackHostPort(
  envName: string,
  rawValue: string | undefined
): {
  host: string;
  hostname: string;
  port: number;
} {
  const host = rawValue?.trim();
  if (!host) {
    throw new Error(
      `${envName} must be set when running emulator tests. Run via \`npm run test:integration\`.`
    );
  }

  const lastColon = host.lastIndexOf(':');
  if (lastColon <= 0) {
    throw new Error(`${envName} must be in "host:port" format, got "${host}".`);
  }

  const hostname = host.slice(0, lastColon);
  const port = Number(host.slice(lastColon + 1));
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`${envName} has an invalid port in "${host}".`);
  }

  if (!LOOPBACK_HOSTS.has(hostname.toLowerCase())) {
    throw new Error(
      `${envName} must point to a loopback address (127.0.0.1, localhost, or [::1]), got "${hostname}".`
    );
  }

  return { host, hostname, port };
}

export function getEmulatorConfig(env: NodeJS.ProcessEnv = process.env): EmulatorConfig {
  const firestore = parseLoopbackHostPort('FIRESTORE_EMULATOR_HOST', env.FIRESTORE_EMULATOR_HOST);
  const auth = parseLoopbackHostPort(
    'FIREBASE_AUTH_EMULATOR_HOST',
    env.FIREBASE_AUTH_EMULATOR_HOST
  );

  const projectId =
    env.GCLOUD_PROJECT?.trim() || env.GOOGLE_CLOUD_PROJECT?.trim() || DEFAULT_EMULATOR_PROJECT_ID;

  if (!projectId.startsWith('demo-')) {
    throw new Error(
      `Emulator test projectId must start with "demo-" to prevent touching real projects, got "${projectId}".`
    );
  }

  return {
    projectId,
    firestoreHost: firestore.host,
    firestoreHostname: firestore.hostname,
    firestorePort: firestore.port,
    authHost: auth.host
  };
}

export function getTestAdminApp(): App {
  const { projectId } = getEmulatorConfig();
  const existing = getApps().find((app) => app.name === TEST_ADMIN_APP_NAME);
  if (existing) {
    return existing;
  }

  return initializeApp({ projectId }, TEST_ADMIN_APP_NAME);
}

export function getTestFirestore(): Firestore {
  return getFirestore(getTestAdminApp());
}

export function getTestAuth(): Auth {
  return getAuth(getTestAdminApp());
}

export async function disposeTestAdminApp(): Promise<void> {
  const existing = getApps().find((app) => app.name === TEST_ADMIN_APP_NAME);
  if (existing) {
    await deleteApp(existing);
  }
}

export async function clearFirestoreEmulator(): Promise<void> {
  const { firestoreHost, projectId } = getEmulatorConfig();
  const url = `http://${firestoreHost}/emulator/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  const response = await fetch(url, { method: 'DELETE' });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Failed to clear Firestore emulator (${response.status} ${response.statusText}): ${body}`
    );
  }
}

export async function clearAuthEmulator(): Promise<void> {
  const { authHost, projectId } = getEmulatorConfig();
  const url = `http://${authHost}/emulator/v1/projects/${encodeURIComponent(projectId)}/accounts`;
  const response = await fetch(url, { method: 'DELETE' });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Failed to clear Auth emulator (${response.status} ${response.statusText}): ${body}`
    );
  }
}

export async function clearEmulators(): Promise<void> {
  await Promise.all([clearFirestoreEmulator(), clearAuthEmulator()]);
}
