const dollarGroupingFormatter = new Intl.NumberFormat('en-US', {
  useGrouping: true,
  maximumFractionDigits: 0
});

export function assertCents(cents: number): void {
  if (typeof cents !== 'number' || !Number.isSafeInteger(cents)) {
    throw new RangeError(`Money amounts must be safe integer cents, received ${String(cents)}.`);
  }
}

export function formatCents(cents: number): string {
  assertCents(cents);

  const negative = cents < 0;
  const absCents = Math.abs(cents);
  const wholeDollars = Math.floor(absCents / 100);
  const remainderCents = absCents % 100;

  const formattedDollars = dollarGroupingFormatter.format(wholeDollars);
  const formattedCents = String(remainderCents).padStart(2, '0');

  return `${negative ? '-' : ''}$${formattedDollars}.${formattedCents}`;
}
