import { describe, expect, it, vi } from 'vitest';
import {
  buildAppShellAssetSet,
  createServiceWorkerHandlers,
  getShellCacheName,
  isBypassedPathname,
  isCacheableStaticResponse,
  shouldCacheAppShellRequest,
  type CacheLike,
  type CacheStorageLike
} from './service-worker-policy';

function createMemoryCacheStorage(initial: Record<string, Record<string, Response>> = {}): {
  storage: CacheStorageLike;
  cachesMap: Map<string, Map<string, Response>>;
} {
  const cachesMap = new Map<string, Map<string, Response>>();
  for (const [name, entries] of Object.entries(initial)) {
    cachesMap.set(name, new Map(Object.entries(entries)));
  }

  function keyOf(req: RequestInfo | URL): string {
    if (typeof req === 'string') {
      return req.startsWith('http://') || req.startsWith('https://') ? new URL(req).pathname : req;
    }
    if (req instanceof URL) {
      return req.pathname;
    }
    return new URL(req.url).pathname;
  }

  const storage: CacheStorageLike = {
    async open(cacheName: string): Promise<CacheLike> {
      let bucket = cachesMap.get(cacheName);
      if (!bucket) {
        bucket = new Map<string, Response>();
        cachesMap.set(cacheName, bucket);
      }
      return {
        async addAll(requests: readonly string[]): Promise<void> {
          for (const path of requests) {
            bucket!.set(
              keyOf(path),
              new Response(`precached:${path}`, {
                status: 200,
                headers: { 'content-type': 'application/javascript' }
              })
            );
          }
        },
        async match(request: RequestInfo | URL): Promise<Response | undefined> {
          const found = bucket!.get(keyOf(request));
          return found ? found.clone() : undefined;
        },
        async put(request: RequestInfo | URL, response: Response): Promise<void> {
          bucket!.set(keyOf(request), response.clone());
        }
      };
    },
    async keys(): Promise<string[]> {
      return [...cachesMap.keys()];
    },
    async delete(cacheName: string): Promise<boolean> {
      return cachesMap.delete(cacheName);
    }
  };

  return { storage, cachesMap };
}

const ORIGIN = 'https://choredojo.example.com';
const SAMPLE_ASSETS = [
  '/_app/immutable/entry/start.abc123.js',
  '/_app/immutable/assets/app.def456.css',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/icons/icon-192.png'
];

describe('service worker app-shell caching and bypass policy', () => {
  it('identifies sensitive, API, auth proxy, internal, and SvelteKit data paths as strictly bypassed', () => {
    for (const bypassed of [
      '/api',
      '/api/rev',
      '/api/auth/session',
      '/api/auth/logout',
      '/api/kid/home',
      '/api/approvals',
      '/api/profile/switch',
      '/__/auth',
      '/__/auth/handler',
      '/__/auth/iframe',
      '/__/auth/experiments.js',
      '/internal',
      '/internal/tick',
      '/healthz',
      '/family/export',
      '/home/__data.json',
      '/manage/approve/__data.json',
      '/service-worker.js',
      '//api/rev',
      '/foo/../api/rev',
      '/%E0%A4%A'
    ]) {
      expect(isBypassedPathname(bypassed), `expected ${bypassed} to be bypassed`).toBe(true);
    }

    for (const staticPath of SAMPLE_ASSETS) {
      expect(isBypassedPathname(staticPath), `expected ${staticPath} to be allowed`).toBe(false);
    }
  });

  it('allows only same-origin GET non-navigate requests for known static app-shell assets', () => {
    const assets = buildAppShellAssetSet([
      ...SAMPLE_ASSETS,
      '/api/rev',
      '/__/auth/handler',
      '/internal/tick'
    ]);

    expect(assets.has('/api/rev')).toBe(false);
    expect(assets.has('/__/auth/handler')).toBe(false);
    expect(assets.has('/internal/tick')).toBe(false);

    // Allowed static asset GET
    expect(
      shouldCacheAppShellRequest({
        request: {
          url: `${ORIGIN}/_app/immutable/entry/start.abc123.js`,
          method: 'GET',
          mode: 'cors'
        },
        origin: ORIGIN,
        assetPathnames: assets
      })
    ).toBe(true);

    // Non-GET requests are strictly bypassed (no offline writes)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      expect(
        shouldCacheAppShellRequest({
          request: {
            url: `${ORIGIN}/_app/immutable/entry/start.abc123.js`,
            method,
            mode: 'cors'
          },
          origin: ORIGIN,
          assetPathnames: assets
        }),
        `expected ${method} to be bypassed`
      ).toBe(false);
    }

    // Navigation requests and dynamic routes are strictly bypassed
    for (const route of [
      '/',
      '/login',
      '/join',
      '/setup',
      '/home',
      '/progress',
      '/wallet',
      '/board',
      '/manage/approve',
      '/manage/chores',
      '/family',
      '/api/rev',
      '/__/auth/handler',
      '/internal/tick',
      '/healthz'
    ]) {
      expect(
        shouldCacheAppShellRequest({
          request: {
            url: `${ORIGIN}${route}`,
            method: 'GET',
            mode: 'navigate'
          },
          origin: ORIGIN,
          assetPathnames: assets
        }),
        `expected navigation to ${route} to be bypassed`
      ).toBe(false);

      expect(
        shouldCacheAppShellRequest({
          request: {
            url: `${ORIGIN}${route}`,
            method: 'GET',
            mode: 'same-origin'
          },
          origin: ORIGIN,
          assetPathnames: assets
        }),
        `expected fetch of ${route} to be bypassed`
      ).toBe(false);
    }

    // Cross-origin requests and query-stringed requests are bypassed
    expect(
      shouldCacheAppShellRequest({
        request: {
          url: 'https://accounts.google.com/o/oauth2/auth',
          method: 'GET',
          mode: 'cors'
        },
        origin: ORIGIN,
        assetPathnames: assets
      })
    ).toBe(false);

    expect(
      shouldCacheAppShellRequest({
        request: {
          url: `${ORIGIN}/manifest.webmanifest?v=2`,
          method: 'GET',
          mode: 'same-origin'
        },
        origin: ORIGIN,
        assetPathnames: assets
      })
    ).toBe(false);
  });

  it('precaches static app-shell assets on install and deletes only stale ChoreDojo shell caches on activate', async () => {
    const { storage, cachesMap } = createMemoryCacheStorage({
      [getShellCacheName('v0')]: { '/old.js': new Response('old') },
      'other-app-v1': { '/unrelated.js': new Response('keep-me') }
    });
    const skipWaiting = vi.fn(async () => {});
    const claimClients = vi.fn(async () => {});

    const handlers = createServiceWorkerHandlers({
      version: 'v1',
      assets: [...SAMPLE_ASSETS, '/api/rev', '/__/auth/handler'],
      origin: ORIGIN,
      caches: storage,
      skipWaiting,
      claimClients
    });

    await handlers.handleInstall();
    expect(skipWaiting).toHaveBeenCalledTimes(1);
    const activeCache = cachesMap.get(getShellCacheName('v1'));
    expect(activeCache).toBeDefined();
    expect(activeCache!.has('/_app/immutable/entry/start.abc123.js')).toBe(true);
    expect(activeCache!.has('/manifest.webmanifest')).toBe(true);
    expect(activeCache!.has('/api/rev')).toBe(false);
    expect(activeCache!.has('/__/auth/handler')).toBe(false);

    await handlers.handleActivate();
    expect(claimClients).toHaveBeenCalledTimes(1);
    expect([...cachesMap.keys()].sort()).toEqual([getShellCacheName('v1'), 'other-app-v1'].sort());
    expect(cachesMap.has(getShellCacheName('v0'))).toBe(false);
    expect(cachesMap.has('other-app-v1')).toBe(true);
  });

  it('serves cached static assets fast on fetch, bypasses dynamic/API/auth requests completely, and never caches private or error responses', async () => {
    const { storage, cachesMap } = createMemoryCacheStorage();
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/favicon.svg')) {
        return new Response('<svg/>', {
          status: 200,
          headers: { 'content-type': 'image/svg+xml' }
        });
      }
      if (url.endsWith('/icons/icon-192.png')) {
        return new Response('no-store-body', {
          status: 200,
          headers: { 'cache-control': 'no-store' }
        });
      }
      return new Response('missing', { status: 404 });
    });

    const handlers = createServiceWorkerHandlers({
      version: 'v2',
      assets: SAMPLE_ASSETS,
      origin: ORIGIN,
      caches: storage,
      fetchFn
    });

    // Precached static asset hits cache directly with zero network fetches
    const cache = await storage.open(handlers.cacheName);
    await cache.put(
      '/_app/immutable/entry/start.abc123.js',
      new Response('console.log("cached")', { status: 200 })
    );

    const cachedPromise = handlers.handleFetch(
      new Request(`${ORIGIN}/_app/immutable/entry/start.abc123.js`, { method: 'GET' })
    );
    expect(cachedPromise).not.toBeNull();
    const cachedResponse = await cachedPromise!;
    expect(await cachedResponse.text()).toBe('console.log("cached")');
    expect(fetchFn).not.toHaveBeenCalled();

    // Uncached allowed static asset falls back to network and caches HTTP 200 response
    const missPromise = handlers.handleFetch(
      new Request(`${ORIGIN}/favicon.svg`, { method: 'GET' })
    );
    expect(missPromise).not.toBeNull();
    const missResponse = await missPromise!;
    expect(missResponse.status).toBe(200);
    expect(await missResponse.text()).toBe('<svg/>');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(cachesMap.get(handlers.cacheName)?.has('/favicon.svg')).toBe(true);

    // Response with Cache-Control: no-store is returned but never written to cache
    const noStorePromise = handlers.handleFetch(
      new Request(`${ORIGIN}/icons/icon-192.png`, { method: 'GET' })
    );
    expect(noStorePromise).not.toBeNull();
    const noStoreResponse = await noStorePromise!;
    expect(noStoreResponse.status).toBe(200);
    expect(cachesMap.get(handlers.cacheName)?.has('/icons/icon-192.png')).toBe(false);

    // Non-200 response is never written to cache
    const notFoundPromise = handlers.handleFetch(
      new Request(`${ORIGIN}/apple-touch-icon.png`, { method: 'GET' })
    );
    expect(notFoundPromise).not.toBeNull();
    const notFoundResponse = await notFoundPromise!;
    expect(notFoundResponse.status).toBe(404);
    expect(cachesMap.get(handlers.cacheName)?.has('/apple-touch-icon.png')).toBe(false);

    // Bypassed requests return null synchronously so SW does not call event.respondWith
    expect(handlers.handleFetch(new Request(`${ORIGIN}/api/rev`, { method: 'GET' }))).toBeNull();
    expect(
      handlers.handleFetch(new Request(`${ORIGIN}/__/auth/handler?state=123`, { method: 'GET' }))
    ).toBeNull();
    expect(
      handlers.handleFetch(new Request(`${ORIGIN}/api/kid/home`, { method: 'POST', body: '{}' }))
    ).toBeNull();
    expect(
      handlers.handleFetch(new Request(`${ORIGIN}/internal/tick`, { method: 'POST' }))
    ).toBeNull();
    expect(handlers.handleFetch(new Request(`${ORIGIN}/home`, { method: 'GET' }))).toBeNull();
    expect(
      handlers.handleFetch(new Request(`${ORIGIN}/manage/approve`, { method: 'GET' }))
    ).toBeNull();
  });

  it('never allows caching responses with Set-Cookie, private, no-store, or non-200 status', () => {
    expect(isCacheableStaticResponse(new Response('ok', { status: 200 }))).toBe(true);
    expect(
      isCacheableStaticResponse(
        new Response('private', {
          status: 200,
          headers: { 'cache-control': 'private, max-age=60' }
        })
      )
    ).toBe(false);
    expect(
      isCacheableStaticResponse(
        new Response('nostore', { status: 200, headers: { 'cache-control': 'no-store' } })
      )
    ).toBe(false);
    expect(
      isCacheableStaticResponse(
        new Response('cookie', { status: 200, headers: { 'set-cookie': 'choredojo_session=abc' } })
      )
    ).toBe(false);
    expect(isCacheableStaticResponse(new Response('err', { status: 500 }))).toBe(false);
    expect(isCacheableStaticResponse(new Response(null, { status: 302 }))).toBe(false);
  });
});
