import { deleteApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

const RUNTIME_ADMIN_APP_NAME = 'choredojo-runtime';

function getRuntimeAdminApp(env: NodeJS.ProcessEnv = process.env): App {
  const existing = getApps().find((app) => app.name === RUNTIME_ADMIN_APP_NAME);
  if (existing) {
    return existing;
  }

  if (env.FIRESTORE_EMULATOR_HOST && !env.METADATA_SERVER_DETECTION) {
    env.METADATA_SERVER_DETECTION = 'none';
  }

  const projectId = env.GOOGLE_CLOUD_PROJECT?.trim() || env.GCLOUD_PROJECT?.trim();
  return projectId
    ? initializeApp({ projectId }, RUNTIME_ADMIN_APP_NAME)
    : initializeApp(undefined, RUNTIME_ADMIN_APP_NAME);
}

export function getRuntimeFirestore(env: NodeJS.ProcessEnv = process.env): Firestore {
  return getFirestore(getRuntimeAdminApp(env));
}

export function getRuntimeAuth(env: NodeJS.ProcessEnv = process.env): Auth {
  return getAuth(getRuntimeAdminApp(env));
}

export async function disposeRuntimeAdminApp(): Promise<void> {
  const existing = getApps().find((app) => app.name === RUNTIME_ADMIN_APP_NAME);
  if (existing) {
    await deleteApp(existing);
  }
}
