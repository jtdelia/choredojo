export const SHELL_CACHE_PREFIX = 'choredojo-shell-';

export const BYPASSED_PATH_PREFIXES = [
  '/api',
  '/__/auth',
  '/internal',
  '/healthz',
  '/family/export'
] as const;

export interface CacheLike {
  addAll(requests: readonly string[]): Promise<void>;
  match(request: RequestInfo | URL): Promise<Response | undefined>;
  put(request: RequestInfo | URL, response: Response): Promise<void>;
}

export interface CacheStorageLike {
  open(cacheName: string): Promise<CacheLike>;
  keys(): Promise<string[]>;
  delete(cacheName: string): Promise<boolean>;
}

export interface ServiceWorkerHandlerDeps {
  version: string;
  assets: readonly string[];
  origin: string;
  caches: CacheStorageLike;
  fetchFn?: typeof fetch;
  skipWaiting?: () => Promise<void>;
  claimClients?: () => Promise<void>;
}

export interface ServiceWorkerHandlers {
  readonly cacheName: string;
  readonly assetPathnames: ReadonlySet<string>;
  handleInstall(): Promise<void>;
  handleActivate(): Promise<void>;
  handleFetch(request: Request): Promise<Response> | null;
}

export function getShellCacheName(version: string): string {
  return `${SHELL_CACHE_PREFIX}${version}`;
}

function normalizePathname(rawPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }

  if (decoded.includes('\0') || decoded.includes('\\')) {
    return null;
  }

  const collapsed = decoded.replace(/\/{2,}/g, '/');
  const resolved: string[] = [];

  for (const segment of collapsed.split('/')) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }

  return `/${resolved.join('/')}`;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isBypassedPathname(rawPathname: string): boolean {
  const pathname = normalizePathname(rawPathname);
  if (pathname === null) {
    return true;
  }

  if (pathname === '/service-worker.js' || pathname.endsWith('/__data.json')) {
    return true;
  }

  for (const prefix of BYPASSED_PATH_PREFIXES) {
    if (matchesPrefix(pathname, prefix)) {
      return true;
    }
  }

  return false;
}

export function buildAppShellAssetSet(assets: readonly string[]): ReadonlySet<string> {
  const allowed = new Set<string>();

  for (const asset of assets) {
    if (!asset.startsWith('/')) {
      continue;
    }
    const normalized = normalizePathname(asset);
    if (!normalized || isBypassedPathname(normalized)) {
      continue;
    }
    allowed.add(normalized);
  }

  return allowed;
}

export function shouldCacheAppShellRequest(input: {
  request: Pick<Request, 'url' | 'method' | 'mode'>;
  origin: string;
  assetPathnames: ReadonlySet<string>;
}): boolean {
  if (input.request.method.toUpperCase() !== 'GET') {
    return false;
  }

  if (input.request.mode === 'navigate') {
    return false;
  }

  let url: URL;
  try {
    url = new URL(input.request.url);
  } catch {
    return false;
  }

  if (url.origin !== input.origin || url.search !== '') {
    return false;
  }

  if (isBypassedPathname(url.pathname)) {
    return false;
  }

  return input.assetPathnames.has(url.pathname);
}

export function isCacheableStaticResponse(response: Response): boolean {
  if (!response.ok || response.status !== 200) {
    return false;
  }

  if (response.type !== 'basic' && response.type !== 'default') {
    return false;
  }

  if (response.headers.has('set-cookie')) {
    return false;
  }

  const cacheControl = response.headers.get('cache-control')?.toLowerCase() ?? '';
  if (cacheControl.includes('no-store') || cacheControl.includes('private')) {
    return false;
  }

  return true;
}

export function createServiceWorkerHandlers(deps: ServiceWorkerHandlerDeps): ServiceWorkerHandlers {
  const cacheName = getShellCacheName(deps.version);
  const assetPathnames = buildAppShellAssetSet(deps.assets);
  const fetchFn = deps.fetchFn ?? fetch;

  return {
    cacheName,
    assetPathnames,

    async handleInstall(): Promise<void> {
      const cache = await deps.caches.open(cacheName);
      if (assetPathnames.size > 0) {
        await cache.addAll([...assetPathnames]);
      }
      if (deps.skipWaiting) {
        await deps.skipWaiting();
      }
    },

    async handleActivate(): Promise<void> {
      const keys = await deps.caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(SHELL_CACHE_PREFIX) && key !== cacheName)
          .map((staleKey) => deps.caches.delete(staleKey))
      );
      if (deps.claimClients) {
        await deps.claimClients();
      }
    },

    handleFetch(request: Request): Promise<Response> | null {
      if (
        !shouldCacheAppShellRequest({
          request,
          origin: deps.origin,
          assetPathnames
        })
      ) {
        return null;
      }

      const pathname = new URL(request.url).pathname;

      return (async () => {
        const cache = await deps.caches.open(cacheName);
        const cached = await cache.match(pathname);
        if (cached) {
          return cached;
        }

        const networkResponse = await fetchFn(request);
        if (isCacheableStaticResponse(networkResponse)) {
          await cache.put(pathname, networkResponse.clone());
        }
        return networkResponse;
      })();
    }
  };
}
