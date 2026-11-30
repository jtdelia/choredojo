function isPrivateOrLoopbackIp(raw: string): boolean {
  const ip = raw
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (ip.length === 0) {
    return true;
  }

  // Strip IPv4-mapped IPv6 prefix if present
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;

  if (normalized === '::1' || normalized === 'localhost') {
    return true;
  }

  // IPv6 private / link-local / unique-local
  if (normalized.includes(':')) {
    return (
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb') ||
      normalized === '::'
    );
  }

  // IPv4 validation and private / loopback / link-local ranges
  const parts = normalized.split('.');
  if (parts.length !== 4) {
    return true;
  }
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (octets.some((n) => n < 0 || n > 255)) {
    return true;
  }

  const [a, b] = octets;
  if (a === 10 || a === 127 || a === 0) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }

  return false;
}

function extractRightmostForwardedIp(forwardedFor: string | null): string | null {
  if (!forwardedFor) {
    return null;
  }

  const entries = forwardedFor
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (entries.length === 0) {
    return null;
  }

  // Cloud Run / Google Front End appends the real client IP on the right.
  // Never trust client-injected leftmost entries; prefer the rightmost non-private IP.
  for (let i = entries.length - 1; i >= 0; i--) {
    if (!isPrivateOrLoopbackIp(entries[i])) {
      return entries[i];
    }
  }

  return entries[entries.length - 1] ?? null;
}

export interface ResolveRateLimitKeyOptions {
  trustCloudRunXff?: boolean;
}

export function resolveRateLimitKey(
  request: Request,
  getClientAddress?: () => string,
  options: ResolveRateLimitKeyOptions = {}
): string {
  const trustCloudRunXff = options.trustCloudRunXff ?? Boolean(process.env.K_SERVICE);

  if (trustCloudRunXff) {
    const forwardedIp = extractRightmostForwardedIp(request.headers.get('x-forwarded-for'));
    if (forwardedIp) {
      return forwardedIp;
    }
  }

  if (typeof getClientAddress === 'function') {
    try {
      const address = getClientAddress().trim();
      if (address.length > 0) {
        return address;
      }
    } catch {
      // Fall through to default key when adapter address is unavailable.
    }
  }

  return 'global';
}
