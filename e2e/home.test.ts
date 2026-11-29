import { expect, test } from '@playwright/test';

function parseRgb(color: string): [number, number, number] {
  const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) {
    throw new Error(`Expected rgb() color, received: ${color}`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function relativeBrightness([r, g, b]: [number, number, number]): number {
  return (r * 299 + g * 587 + b * 114) / 1000;
}

test('placeholder home page renders cleanly on a 390x844 mobile viewport', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1, name: 'ChoreDojo' })).toBeVisible();
  await expect(page.getByText(/self-hosted chore and allowance/i)).toBeVisible();

  const actionButton = page.getByRole('button', { name: /ready for setup/i });
  await expect(actionButton).toBeVisible();

  const box = await actionButton.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);

  await actionButton.click();
  await expect(page.getByText(/first-run family setup arrives in phase 1/i)).toBeVisible();

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  );
  expect(hasHorizontalOverflow).toBe(false);
});

test('placeholder home page switches design tokens between light and dark system themes', async ({
  page
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');

  const lightStyles = await page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const card = document.querySelector('[data-testid="dojo-card"]');
    return {
      canvasBg: body.backgroundColor,
      inkColor: body.color,
      cardBg: card ? getComputedStyle(card).backgroundColor : ''
    };
  });

  await page.emulateMedia({ colorScheme: 'dark' });

  const darkStyles = await page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const card = document.querySelector('[data-testid="dojo-card"]');
    return {
      canvasBg: body.backgroundColor,
      inkColor: body.color,
      cardBg: card ? getComputedStyle(card).backgroundColor : ''
    };
  });

  expect(lightStyles.cardBg).not.toBe('');
  expect(darkStyles.cardBg).not.toBe('');
  expect(lightStyles.canvasBg).not.toBe(darkStyles.canvasBg);
  expect(lightStyles.cardBg).not.toBe(darkStyles.cardBg);
  expect(lightStyles.inkColor).not.toBe(darkStyles.inkColor);

  // Light theme has bright canvas and dark ink; dark theme has dark canvas and bright ink
  expect(relativeBrightness(parseRgb(lightStyles.canvasBg))).toBeGreaterThan(220);
  expect(relativeBrightness(parseRgb(lightStyles.inkColor))).toBeLessThan(60);
  expect(relativeBrightness(parseRgb(darkStyles.canvasBg))).toBeLessThan(40);
  expect(relativeBrightness(parseRgb(darkStyles.inkColor))).toBeGreaterThan(200);
});
