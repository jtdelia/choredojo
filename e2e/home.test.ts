import { expect, test } from '@playwright/test';
import {
  completeFirstRunSetup,
  expectMinTapTarget,
  expectNoHorizontalOverflow,
  parseRgb,
  relativeBrightness,
  resetTestState
} from './helpers';

test.beforeEach(async () => {
  await resetTestState();
});

test('landing page renders cleanly at 390x844 with >= 44px tap targets and no overflow', async ({
  page
}) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1, name: 'ChoreDojo' })).toBeVisible();
  await expect(page.getByText(/ready for first-run family setup/i)).toBeVisible();

  const signInLink = page.getByRole('link', { name: /sign in to set up family/i });
  const joinLink = page.getByRole('link', { name: /link a kid device/i });

  await expectMinTapTarget(signInLink);
  await expectMinTapTarget(joinLink);
  await expectNoHorizontalOverflow(page);

  await signInLink.click();
  await page.waitForURL('**/login');
  await expectMinTapTarget(page.getByRole('button', { name: 'Sign in via emulator' }));
  await expectNoHorizontalOverflow(page);
});

test('light and dark design tokens, per-kid accent colors, tap targets, and overflow checks hold across screens', async ({
  page
}) => {
  // 1. Light vs Dark tokens on landing page
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');

  const lightTokens = await page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const card = document.querySelector('[data-testid="dojo-card"]');
    return {
      canvasBg: body.backgroundColor,
      inkColor: body.color,
      cardBg: card ? getComputedStyle(card).backgroundColor : ''
    };
  });

  await page.emulateMedia({ colorScheme: 'dark' });

  const darkTokens = await page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const card = document.querySelector('[data-testid="dojo-card"]');
    return {
      canvasBg: body.backgroundColor,
      inkColor: body.color,
      cardBg: card ? getComputedStyle(card).backgroundColor : ''
    };
  });

  expect(lightTokens.cardBg).not.toBe('');
  expect(darkTokens.cardBg).not.toBe('');
  expect(lightTokens.canvasBg).not.toBe(darkTokens.canvasBg);
  expect(lightTokens.cardBg).not.toBe(darkTokens.cardBg);
  expect(lightTokens.inkColor).not.toBe(darkTokens.inkColor);

  expect(relativeBrightness(parseRgb(lightTokens.canvasBg))).toBeGreaterThan(220);
  expect(relativeBrightness(parseRgb(lightTokens.inkColor))).toBeLessThan(60);
  expect(relativeBrightness(parseRgb(darkTokens.canvasBg))).toBeLessThan(40);
  expect(relativeBrightness(parseRgb(darkTokens.inkColor))).toBeGreaterThan(200);

  // 2. Complete setup and verify parent screens + tap targets + no horizontal overflow
  await page.emulateMedia({ colorScheme: 'light' });
  await completeFirstRunSetup(page);

  const parentMobileNav = page.getByRole('navigation', { name: 'Parent mobile navigation' });
  await expectMinTapTarget(parentMobileNav.getByRole('link', { name: 'Approve' }));
  await expectMinTapTarget(parentMobileNav.getByRole('link', { name: 'Chores' }));
  await expectMinTapTarget(parentMobileNav.getByRole('link', { name: 'Family' }));
  await expectMinTapTarget(page.getByRole('button', { name: /Switch profile/i }));
  await expectNoHorizontalOverflow(page);

  await parentMobileNav.getByRole('link', { name: 'Family' }).click();
  await page.waitForURL('**/family');
  await expectMinTapTarget(page.getByRole('button', { name: 'Add kid' }));
  await expectMinTapTarget(page.getByRole('button', { name: 'Create link code' }));
  await expectMinTapTarget(page.getByRole('button', { name: 'Save time zone' }));
  await expectMinTapTarget(page.getByRole('button', { name: 'Save belt ladder' }));
  await expectMinTapTarget(page.getByRole('link', { name: /Download family data/i }));
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', { name: 'Add kid' }).click();
  const addKidDialog = page.getByRole('dialog', { name: 'Add a kid' });
  await expectMinTapTarget(addKidDialog.getByRole('button', { name: 'Use initial' }));
  await expectMinTapTarget(addKidDialog.getByRole('button', { name: 'Add kid' }));
  await expectNoHorizontalOverflow(page);
  await addKidDialog.getByRole('button', { name: 'Cancel' }).click();

  // 3. Switch to Riley (ocean) and Sam (forest) to verify per-kid accent color tokens in light & dark modes
  await page.getByRole('button', { name: /Switch profile/i }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Riley/i }).click();
  await page.waitForURL('**/home');
  await expect(page.getByTestId('kid-shell')).toHaveAttribute('data-accent', 'ocean');
  await expectNoHorizontalOverflow(page);

  const kidNav = page.getByRole('navigation', { name: 'Kid navigation' });
  await expectMinTapTarget(kidNav.getByRole('link', { name: 'Home' }));
  await expectMinTapTarget(kidNav.getByRole('link', { name: 'Progress' }));
  await expectMinTapTarget(kidNav.getByRole('link', { name: 'Wallet' }));
  await expectMinTapTarget(page.getByRole('button', { name: 'Switch profile' }));

  const rileyLightAccent = await page
    .getByTestId('kid-shell')
    .evaluate((el) => getComputedStyle(el).getPropertyValue('--accent').trim());

  await page.emulateMedia({ colorScheme: 'dark' });
  const rileyDarkAccent = await page
    .getByTestId('kid-shell')
    .evaluate((el) => getComputedStyle(el).getPropertyValue('--accent').trim());
  expect(rileyLightAccent).not.toBe('');
  expect(rileyDarkAccent).not.toBe('');
  expect(rileyLightAccent).not.toBe(rileyDarkAccent);

  // Switch to Sam (forest) and verify accent color actually changes
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Switch profile' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Sam/i }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Hi, Sam!' })).toBeVisible();
  await expect(page.getByTestId('kid-shell')).toHaveAttribute('data-accent', 'forest');

  const samLightAccent = await page
    .getByTestId('kid-shell')
    .evaluate((el) => getComputedStyle(el).getPropertyValue('--accent').trim());
  expect(samLightAccent).not.toBe('');
  expect(samLightAccent).not.toBe(rileyLightAccent);

  // Check Progress and Wallet kid tabs for overflow
  await kidNav.getByRole('link', { name: 'Progress' }).click();
  await page.waitForURL('**/progress');
  await expectNoHorizontalOverflow(page);

  await kidNav.getByRole('link', { name: 'Wallet' }).click();
  await page.waitForURL('**/wallet');
  await expectNoHorizontalOverflow(page);
});
