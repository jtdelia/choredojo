const EMAIL_SEPARATOR = /[,\n;]+/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function parseParentEmails(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }

  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of raw.split(EMAIL_SEPARATOR)) {
    const normalized = normalizeEmail(part);
    if (normalized.length === 0 || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }

  return result;
}

export function isParentEmailAllowed(
  email: string | null | undefined,
  allowlist: readonly string[]
): boolean {
  if (!email) {
    return false;
  }

  const normalizedCandidate = normalizeEmail(email);
  if (normalizedCandidate.length === 0) {
    return false;
  }

  for (const entry of allowlist) {
    if (normalizeEmail(entry) === normalizedCandidate) {
      return true;
    }
  }

  return false;
}
