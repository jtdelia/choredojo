const dollarGroupingFormatter = new Intl.NumberFormat('en-US', {
  useGrouping: true,
  maximumFractionDigits: 0
});

export interface InterpolateCentsOptions {
  reducedMotion?: boolean;
}

export interface CountUpDurationOptions {
  minMs?: number;
  maxMs?: number;
  reducedMotion?: boolean;
}

export const DEFAULT_COUNT_UP_MIN_MS = 350;
export const DEFAULT_COUNT_UP_MAX_MS = 900;

export function formatUsdCents(cents: number): string {
  const rounded = Number.isFinite(cents) ? Math.round(cents) : 0;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const negative = normalized < 0;
  const absCents = Math.abs(normalized);
  const wholeDollars = Math.floor(absCents / 100);
  const remainderCents = absCents % 100;

  const formattedDollars = dollarGroupingFormatter.format(wholeDollars);
  const formattedCents = String(remainderCents).padStart(2, '0');

  return `${negative ? '-' : ''}$${formattedDollars}.${formattedCents}`;
}

export function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

export function interpolateCents(
  fromCents: number,
  toCents: number,
  progress: number,
  options: InterpolateCentsOptions = {}
): number {
  const start = Number.isFinite(fromCents) ? Math.round(fromCents) : 0;
  const end = Number.isFinite(toCents) ? Math.round(toCents) : 0;

  if (options.reducedMotion || start === end || progress >= 1) {
    return end;
  }

  if (!Number.isFinite(progress) || progress <= 0) {
    return start;
  }

  const eased = easeOutCubic(progress);
  return Math.round(start + (end - start) * eased);
}

export function computeCountUpDurationMs(
  fromCents: number,
  toCents: number,
  options: CountUpDurationOptions = {}
): number {
  if (options.reducedMotion) {
    return 0;
  }

  const start = Number.isFinite(fromCents) ? Math.round(fromCents) : 0;
  const end = Number.isFinite(toCents) ? Math.round(toCents) : 0;
  const delta = Math.abs(end - start);

  if (delta === 0) {
    return 0;
  }

  const minMs = Math.max(0, options.minMs ?? DEFAULT_COUNT_UP_MIN_MS);
  const maxMs = Math.max(minMs, options.maxMs ?? DEFAULT_COUNT_UP_MAX_MS);

  // Scale smoothly from minMs (small rewards like $0.25) toward maxMs ($20+).
  const ratio = Math.min(1, Math.log10(delta + 10) / Math.log10(2010));
  return Math.round(minMs + (maxMs - minMs) * ratio);
}
