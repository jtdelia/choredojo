import { proxyFirebaseAuthRequest } from '$lib/server/auth';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, url, params }) => {
  return proxyFirebaseAuthRequest({
    request,
    url,
    path: params.path
  });
};

export const POST: RequestHandler = async ({ request, url, params }) => {
  return proxyFirebaseAuthRequest({
    request,
    url,
    path: params.path
  });
};

export const HEAD: RequestHandler = async ({ request, url, params }) => {
  return proxyFirebaseAuthRequest({
    request,
    url,
    path: params.path
  });
};
