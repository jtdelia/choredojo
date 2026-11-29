export type PublicFirebaseConfig =
  | {
      configured: true;
      mode: 'firebase';
      apiKey: string;
      authDomain: string;
      projectId: string;
      appId: string;
      emulatorUrl: null;
    }
  | {
      configured: true;
      mode: 'emulator';
      apiKey: string;
      authDomain: string;
      projectId: string;
      appId: string;
      emulatorUrl: string;
    }
  | {
      configured: false;
      mode: 'unconfigured';
      apiKey: null;
      authDomain: null;
      projectId: null;
      appId: null;
      emulatorUrl: null;
    };

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function parseLoopbackEmulatorUrl(rawHost: string | undefined): string | null {
  const host = rawHost?.trim();
  if (!host) {
    return null;
  }

  const lastColon = host.lastIndexOf(':');
  if (lastColon <= 0) {
    return null;
  }

  const hostname = host.slice(0, lastColon).toLowerCase();
  const port = Number(host.slice(lastColon + 1));
  if (!LOOPBACK_HOSTS.has(hostname) || !Number.isInteger(port) || port <= 0 || port > 65535) {
    return null;
  }

  return `http://${host}`;
}

export function getPublicFirebaseConfig(
  env: NodeJS.ProcessEnv = process.env
): PublicFirebaseConfig {
  const emulatorUrl = parseLoopbackEmulatorUrl(env.FIREBASE_AUTH_EMULATOR_HOST);
  if (emulatorUrl) {
    const projectId =
      env.PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
      env.GOOGLE_CLOUD_PROJECT?.trim() ||
      env.GCLOUD_PROJECT?.trim() ||
      'demo-choredojo';

    return {
      configured: true,
      mode: 'emulator',
      apiKey: env.PUBLIC_FIREBASE_API_KEY?.trim() || 'demo-api-key',
      authDomain: env.PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || `${projectId}.firebaseapp.com`,
      projectId,
      appId: env.PUBLIC_FIREBASE_APP_ID?.trim() || '1:000000000000:web:demo',
      emulatorUrl
    };
  }

  const apiKey = env.PUBLIC_FIREBASE_API_KEY?.trim() || '';
  const projectId =
    env.PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    env.GOOGLE_CLOUD_PROJECT?.trim() ||
    env.GCLOUD_PROJECT?.trim() ||
    '';
  const authDomain =
    env.PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || (projectId ? `${projectId}.firebaseapp.com` : '');
  const appId = env.PUBLIC_FIREBASE_APP_ID?.trim() || '';

  if (apiKey && projectId && authDomain && appId) {
    return {
      configured: true,
      mode: 'firebase',
      apiKey,
      authDomain,
      projectId,
      appId,
      emulatorUrl: null
    };
  }

  return {
    configured: false,
    mode: 'unconfigured',
    apiKey: null,
    authDomain: null,
    projectId: null,
    appId: null,
    emulatorUrl: null
  };
}
