/// <reference types="@sveltejs/kit" />
/// <reference lib="webworker" />

import { build, files, version } from '$service-worker';
import { createServiceWorkerHandlers } from '$lib/pwa/service-worker-policy';

const sw = self as unknown as ServiceWorkerGlobalScope;

const handlers = createServiceWorkerHandlers({
  version,
  assets: [...build, ...files],
  origin: sw.location.origin,
  caches: sw.caches,
  fetchFn: (input, init) => sw.fetch(input, init),
  skipWaiting: () => sw.skipWaiting(),
  claimClients: () => sw.clients.claim()
});

sw.addEventListener('install', (event) => {
  event.waitUntil(handlers.handleInstall());
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(handlers.handleActivate());
});

sw.addEventListener('fetch', (event) => {
  const responsePromise = handlers.handleFetch(event.request);
  if (responsePromise) {
    event.respondWith(responsePromise);
  }
});
