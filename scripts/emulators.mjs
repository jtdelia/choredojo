import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN_DIR = path.join(ROOT_DIR, 'node_modules', '.bin');
const IS_POSIX = process.platform !== 'win32';
const READY_TIMEOUT_MS = 120_000;
const SHUTDOWN_TIMEOUT_MS = 10_000;

function readJson(relativePath) {
  return JSON.parse(readFileSync(path.join(ROOT_DIR, relativePath), 'utf8'));
}

function loadEmulatorSettings() {
  const firebaseJson = readJson('firebase.json');
  const firebaserc = readJson('.firebaserc');

  const projectId = firebaserc?.projects?.default ?? 'demo-choredojo';
  const firestore = firebaseJson?.emulators?.firestore ?? {};
  const auth = firebaseJson?.emulators?.auth ?? {};

  const firestoreHost = `${firestore.host ?? '127.0.0.1'}:${firestore.port ?? 8080}`;
  const authHost = `${auth.host ?? '127.0.0.1'}:${auth.port ?? 9099}`;

  return { projectId, firestoreHost, authHost };
}

const MIN_JAVA_MAJOR = 21;

function parseJavaMajorVersion(output) {
  const match = output.match(/version\s+"(\d+)(?:\.(\d+))?/);
  if (!match) {
    return null;
  }
  const major = Number(match[1]);
  if (major === 1 && match[2]) {
    return Number(match[2]);
  }
  return Number.isInteger(major) ? major : null;
}

function hasCompatibleJava(env) {
  const check = spawnSync('java', ['-version'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    env
  });
  if (check.status !== 0) {
    return false;
  }
  const combined = `${check.stdout ?? ''}\n${check.stderr ?? ''}`;
  const major = parseJavaMajorVersion(combined);
  return major !== null && major >= MIN_JAVA_MAJOR;
}

function resolveJavaEnv(baseEnv) {
  if (hasCompatibleJava(baseEnv)) {
    return { ...baseEnv };
  }

  if (process.platform === 'darwin') {
    const candidates = ['/opt/homebrew/opt/openjdk', '/usr/local/opt/openjdk'];
    for (const prefix of candidates) {
      const binDir = path.join(prefix, 'bin');
      const javaBin = path.join(binDir, 'java');
      if (existsSync(javaBin)) {
        const env = {
          ...baseEnv,
          PATH: `${binDir}${path.delimiter}${baseEnv.PATH ?? ''}`
        };
        const javaHome = path.join(prefix, 'libexec', 'openjdk.jdk', 'Contents', 'Home');
        if (existsSync(javaHome)) {
          env.JAVA_HOME = javaHome;
        }
        if (hasCompatibleJava(env)) {
          return env;
        }
      }
    }
  }

  return { ...baseEnv };
}

function binPath(name) {
  const suffix = process.platform === 'win32' ? '.cmd' : '';
  return path.join(BIN_DIR, `${name}${suffix}`);
}

function isRunning(child) {
  return Boolean(child && child.exitCode === null && child.signalCode === null);
}

function signalProcessGroup(child, signal) {
  if (!child?.pid) {
    return;
  }
  try {
    if (IS_POSIX) {
      process.kill(-child.pid, signal);
    } else if (isRunning(child)) {
      child.kill(signal);
    }
  } catch {
    // Process group already exited.
  }
}

async function waitForExit(child, timeoutMs) {
  if (!child) {
    return;
  }

  if (isRunning(child)) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        signalProcessGroup(child, 'SIGKILL');
        resolve();
      }, timeoutMs);

      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  // Sweep any orphaned descendants (such as Java Firestore emulator children) in the group.
  if (IS_POSIX && child.pid) {
    signalProcessGroup(child, 'SIGTERM');
  }
}

async function isHttpReachable(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1000) });
    return true;
  } catch {
    return false;
  }
}

async function waitForEmulators(urls, emulatorProcess) {
  const deadline = Date.now() + READY_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (!isRunning(emulatorProcess)) {
      throw new Error('Firebase emulators exited before becoming ready.');
    }

    const checks = await Promise.all(urls.map((url) => isHttpReachable(url)));
    if (checks.every(Boolean)) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Timed out waiting for Firebase emulators (${urls.join(', ')}).`);
}

async function runDev(extraViteArgs) {
  const { projectId, firestoreHost, authHost } = loadEmulatorSettings();
  const baseEnv = resolveJavaEnv(process.env);
  const appEnv = {
    ...baseEnv,
    FIRESTORE_EMULATOR_HOST: firestoreHost,
    FIREBASE_AUTH_EMULATOR_HOST: authHost,
    GCLOUD_PROJECT: projectId,
    GOOGLE_CLOUD_PROJECT: projectId
  };

  const emulators = spawn(
    binPath('firebase'),
    ['emulators:start', '--only', 'auth,firestore', '--project', projectId],
    {
      cwd: ROOT_DIR,
      env: baseEnv,
      stdio: 'inherit',
      detached: IS_POSIX
    }
  );

  let vite;
  let shuttingDown = false;

  async function shutdown(exitCode) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    signalProcessGroup(vite, 'SIGTERM');

    if (isRunning(emulators) && emulators.pid) {
      try {
        emulators.kill('SIGINT');
      } catch {
        // Already exited.
      }
    } else {
      signalProcessGroup(emulators, 'SIGTERM');
    }

    await Promise.all([
      waitForExit(vite, SHUTDOWN_TIMEOUT_MS),
      waitForExit(emulators, SHUTDOWN_TIMEOUT_MS)
    ]);

    process.exit(exitCode);
  }

  process.on('SIGINT', () => {
    void shutdown(0);
  });
  process.on('SIGTERM', () => {
    void shutdown(0);
  });

  emulators.once('exit', (code) => {
    if (!shuttingDown) {
      void shutdown(code ?? 1);
    }
  });

  try {
    await waitForEmulators([`http://${firestoreHost}/`, `http://${authHost}/`], emulators);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    await shutdown(1);
    return;
  }

  if (shuttingDown) {
    return;
  }

  vite = spawn(binPath('vite'), ['dev', ...extraViteArgs], {
    cwd: ROOT_DIR,
    env: appEnv,
    stdio: 'inherit',
    detached: IS_POSIX
  });

  vite.once('exit', (code) => {
    if (!shuttingDown) {
      void shutdown(code ?? 0);
    }
  });
}

function runExec(command) {
  if (!command) {
    console.error('Usage: node scripts/emulators.mjs exec "<command>"');
    process.exit(1);
  }

  const { projectId } = loadEmulatorSettings();
  const javaEnv = resolveJavaEnv(process.env);
  const env = {
    ...javaEnv,
    PATH: `${BIN_DIR}${path.delimiter}${javaEnv.PATH ?? ''}`,
    GOOGLE_CLOUD_PROJECT: projectId
  };

  const child = spawn(
    binPath('firebase'),
    ['emulators:exec', '--only', 'auth,firestore', '--project', projectId, command],
    {
      cwd: ROOT_DIR,
      env,
      stdio: 'inherit'
    }
  );

  child.once('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 1);
  });
}

const [mode, ...rest] = process.argv.slice(2);

if (mode === 'dev') {
  await runDev(rest);
} else if (mode === 'exec') {
  runExec(rest.join(' '));
} else {
  console.error('Usage: node scripts/emulators.mjs <dev|exec> [args...]');
  process.exit(1);
}
