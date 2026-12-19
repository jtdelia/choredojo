#!/usr/bin/env node
/**
 * Performance budget verification for ChoreDojo:
 *   1. Kid Home (/home) client JavaScript bundle < 100 KB (100,000 bytes gzipped)
 *   2. Production server cold start (`node build/index.js`) to GET /healthz HTTP 200 < 2,000 ms
 *
 * Usage:
 *   node scripts/check-perf-budget.mjs --bundle
 *   node scripts/check-perf-budget.mjs --cold-start
 *   node scripts/check-perf-budget.mjs --bundle --cold-start
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

export const KID_HOME_JS_BUDGET_BYTES = 100_000;
export const COLD_START_BUDGET_MS = 2_000;

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, '..');

/**
 * Inspect the built SvelteKit manifests and compute the exact client JS payload
 * required to hydrate Kid Home (`/(kid)/home`).
 *
 * @param {string} [repoRoot]
 */
export function measureKidHomeBundle(repoRoot = DEFAULT_REPO_ROOT) {
  const clientDir = path.join(repoRoot, '.svelte-kit', 'output', 'client');
  const clientManifestPath = path.join(clientDir, '.vite', 'manifest.json');
  const serverManifestPath = path.join(
    repoRoot,
    '.svelte-kit',
    'output',
    'server',
    'manifest-full.js'
  );

  if (!fs.existsSync(clientManifestPath) || !fs.existsSync(serverManifestPath)) {
    throw new Error(
      'Missing SvelteKit build output. Run `npm run build` before checking the Kid Home JS bundle budget.'
    );
  }

  /** @type {Record<string, { file: string; imports?: string[] }>} */
  const manifest = JSON.parse(fs.readFileSync(clientManifestPath, 'utf8'));
  const serverManifest = fs.readFileSync(serverManifestPath, 'utf8');

  const homeRouteMatch = serverManifest.match(/id:\s*"\/\(kid\)\/home"[\s\S]{0,300}/);
  if (!homeRouteMatch) {
    throw new Error('Could not locate route "/(kid)/home" in SvelteKit server manifest.');
  }

  const layoutsMatch = homeRouteMatch[0].match(/layouts:\s*\[([^\]]*)\]/);
  const leafMatch = homeRouteMatch[0].match(/leaf:\s*(\d+)/);
  if (!leafMatch) {
    throw new Error('Could not parse leaf node index for route "/(kid)/home".');
  }

  const nodeIndices = [
    ...(layoutsMatch
      ? layoutsMatch[1]
          .split(',')
          .map((item) => item.trim())
          .filter((item) => /^\d+$/.test(item))
      : []),
    leafMatch[1]
  ];

  const startKey = Object.keys(manifest).find(
    (key) => key.endsWith('/entry/start.js') || manifest[key].file.includes('entry/start.')
  );
  const appKey = Object.keys(manifest).find(
    (key) => key.endsWith('/entry/app.js') || manifest[key].file.includes('entry/app.')
  );

  if (!startKey || !appKey) {
    throw new Error('Could not locate SvelteKit client start/app entries in Vite manifest.');
  }

  /** @type {Set<string>} */
  const visited = new Set();
  /** @param {string} key */
  const visit = (key) => {
    if (!key || visited.has(key) || !manifest[key]) {
      return;
    }
    visited.add(key);
    for (const imp of manifest[key].imports ?? []) {
      visit(imp);
    }
  };

  visit(startKey);
  visit(appKey);
  for (const idx of nodeIndices) {
    visit(`.svelte-kit/generated/client-optimized/nodes/${idx}.js`);
  }

  /** @type {Array<{ file: string; rawBytes: number; gzipBytes: number }>} */
  const chunks = [];
  let totalRawBytes = 0;
  let totalGzipBytes = 0;

  for (const key of visited) {
    const file = manifest[key].file;
    if (!file.endsWith('.js')) {
      continue;
    }
    const content = fs.readFileSync(path.join(clientDir, file));
    const gzipped = zlib.gzipSync(content, { level: 9 });
    totalRawBytes += content.length;
    totalGzipBytes += gzipped.length;
    chunks.push({
      file,
      rawBytes: content.length,
      gzipBytes: gzipped.length
    });
  }

  chunks.sort((a, b) => b.gzipBytes - a.gzipBytes);
  return { totalGzipBytes, totalRawBytes, chunks, nodeIndices };
}

/** @returns {Promise<number>} */
function reserveFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Could not determine ephemeral TCP port.')));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve(port);
        }
      });
    });
  });
}

/**
 * Spawn the built production Node server (`node build/index.js`) and measure
 * cold start time until `GET /healthz` returns HTTP 200 with `{"ok":true}`.
 *
 * @param {string} [repoRoot]
 * @param {{ timeoutMs?: number }} [options]
 */
export async function measureProductionColdStart(repoRoot = DEFAULT_REPO_ROOT, options = {}) {
  const entryPath = path.join(repoRoot, 'build', 'index.js');
  if (!fs.existsSync(entryPath)) {
    throw new Error('Missing production server build/index.js. Run `npm run build` first.');
  }

  const timeoutMs = options.timeoutMs ?? 10_000;
  const port = await reserveFreePort();
  const healthUrl = `http://127.0.0.1:${port}/healthz`;

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    GCLOUD_PROJECT: process.env.GCLOUD_PROJECT || 'demo-choredojo',
    PARENT_EMAILS: process.env.PARENT_EMAILS || 'parent@example.com'
  };

  let stderr = '';
  let stdout = '';
  let exitedEarly = false;
  /** @type {number | null} */
  let earlyExitCode = null;

  const startedAt = performance.now();
  const child = spawn(process.execPath, [entryPath], {
    cwd: repoRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  child.stdout?.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr?.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  child.once('exit', (code) => {
    exitedEarly = true;
    earlyExitCode = code;
  });

  try {
    while (performance.now() - startedAt < timeoutMs) {
      if (exitedEarly) {
        throw new Error(
          `Production server exited early with code ${String(earlyExitCode)}.\nstdout:\n${stdout}\nstderr:\n${stderr}`
        );
      }

      try {
        const res = await fetch(healthUrl, {
          signal: AbortSignal.timeout(1_500)
        });
        const body = await res.text();
        if (res.status === 200) {
          const elapsedMs = Math.round(performance.now() - startedAt);
          return { elapsedMs, status: res.status, body };
        }
        throw new Error(`GET /healthz returned HTTP ${res.status}: ${body}`);
      } catch (err) {
        // Ignore connection refused while server is still booting
        if (
          err instanceof Error &&
          (err.message.includes('GET /healthz returned HTTP') || exitedEarly)
        ) {
          throw err;
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 15));
    }

    throw new Error(
      `Timed out waiting for GET ${healthUrl} after ${timeoutMs}ms.\nstdout:\n${stdout}\nstderr:\n${stderr}`
    );
  } finally {
    if (!exitedEarly) {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (!exitedEarly) {
            child.kill('SIGKILL');
          }
          resolve(undefined);
        }, 2_000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve(undefined);
        });
      });
    }
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const checkBundle = args.has('--bundle') || args.size === 0;
  const checkColdStart = args.has('--cold-start');

  if (checkBundle) {
    const result = measureKidHomeBundle();
    const gzipKb = (result.totalGzipBytes / 1000).toFixed(2);
    const rawKb = (result.totalRawBytes / 1000).toFixed(2);
    console.log(
      `Kid Home (/home) client JS bundle: ${gzipKb} KB gzip (${result.totalGzipBytes} B) / ${rawKb} KB raw (${result.totalRawBytes} B) across ${result.chunks.length} chunks`
    );
    for (const chunk of result.chunks.slice(0, 8)) {
      console.log(
        `  - ${(chunk.gzipBytes / 1000).toFixed(2).padStart(6)} KB gz | ${(chunk.rawBytes / 1000).toFixed(2).padStart(6)} KB raw | ${chunk.file}`
      );
    }
    if (result.totalGzipBytes >= KID_HOME_JS_BUDGET_BYTES) {
      console.error(
        `FAIL: Kid Home client JS (${result.totalGzipBytes} B gzip) exceeds budget of ${KID_HOME_JS_BUDGET_BYTES} B (100 KB).`
      );
      process.exitCode = 1;
    } else {
      console.log(
        `PASS: Kid Home client JS is strictly under 100 KB (${KID_HOME_JS_BUDGET_BYTES} B).`
      );
    }
  }

  if (checkColdStart) {
    const result = await measureProductionColdStart();
    console.log(
      `Production server cold start to GET /healthz: ${result.elapsedMs} ms (HTTP ${result.status} ${result.body})`
    );
    if (result.body !== '{"ok":true}') {
      console.error(`FAIL: Unexpected /healthz body: ${result.body}`);
      process.exitCode = 1;
    } else if (result.elapsedMs >= COLD_START_BUDGET_MS) {
      console.error(
        `FAIL: Production cold start (${result.elapsedMs} ms) exceeds budget of ${COLD_START_BUDGET_MS} ms.`
      );
      process.exitCode = 1;
    } else {
      console.log(`PASS: Production cold start is strictly under ${COLD_START_BUDGET_MS} ms.`);
    }
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  await main();
}
