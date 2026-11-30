import { expect, test, type Page } from '@playwright/test';
import {
  assertNoFirebaseClientCredentialsPersisted,
  completeFirstRunSetup,
  createKidLinkCode,
  expectNoHorizontalOverflow,
  MOBILE_CONTEXT_OPTIONS,
  resetTestState,
  submitPinInDialog
} from './helpers';

test.beforeEach(async () => {
  await resetTestState();
});

async function assertKidBlockedFromParentRoutes(kidPage: Page): Promise<void> {
  for (const parentPath of [
    '/family',
    '/%66amily',
    '/manage/approve',
    '/%6danage/approve',
    '/manage/chores',
    '/setup',
    '/%73etup'
  ]) {
    await kidPage.goto(parentPath);
    await kidPage.waitForURL('**/home');
    await expect(kidPage.getByRole('heading', { level: 1, name: 'Family settings' })).toHaveCount(
      0
    );
    await expect(kidPage.getByRole('heading', { level: 1, name: 'Approvals' })).toHaveCount(0);
    await expect(kidPage.getByText(/Allowlisted parents/i)).toHaveCount(0);
    await expect(kidPage.getByText(/Link a kid device/i)).toHaveCount(0);
  }

  // GET /family/export must return 403 and never leak family data
  const exportRes = await kidPage.request.get('/family/export');
  expect(exportRes.status()).toBe(403);
  const exportText = await exportRes.text();
  expect(exportText).not.toContain('The Tanaka Family');
  expect(exportText).not.toContain('parent@example.com');

  // Parent mutations must also be denied with 403
  const addKidRes = await kidPage.request.post('/family?/addKid', {
    form: { name: 'Sneaky', color: 'ocean', pin: '9999' }
  });
  expect(addKidRes.status()).toBe(403);
}

test('unlocked kid link code links a second device and blocks all parent routes and export', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page);
  await assertNoFirebaseClientCredentialsPersisted(page);

  const unlockedCode = await createKidLinkCode(page);
  await expect(page.getByText(/Unlocked \(any kid profile\)/i)).toBeVisible();

  const kidContext = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
  const kidPage = await kidContext.newPage();

  try {
    await kidPage.goto('/join');
    await expect(
      kidPage.getByRole('heading', { level: 1, name: 'Link a kid device' })
    ).toBeVisible();
    await expectNoHorizontalOverflow(kidPage);

    await kidPage.getByLabel('6-digit link code').fill(unlockedCode);
    await kidPage.getByRole('button', { name: 'Link device' }).click();

    await kidPage.waitForURL('**/home');
    await expect(
      kidPage.getByRole('heading', { level: 1, name: 'Who is using ChoreDojo?' })
    ).toBeVisible();
    await expect(kidPage.getByRole('button', { name: /Riley/i })).toBeVisible();
    await expect(kidPage.getByRole('button', { name: /Sam/i })).toBeVisible();
    // Parent profile must never appear on a kid device
    await expect(kidPage.getByRole('button', { name: /Alex/i })).toHaveCount(0);

    // Unlock Riley with PIN
    await kidPage.getByRole('button', { name: /Riley/i }).click();
    await submitPinInDialog(kidPage, '2222');

    await expect(kidPage.getByRole('heading', { level: 1, name: 'Hi, Riley!' })).toBeVisible();
    await expect(kidPage.getByTestId('kid-shell')).toHaveAttribute('data-accent', 'ocean');
    await expect(kidPage.getByRole('button', { name: 'Switch profile' })).toBeVisible();
    await expectNoHorizontalOverflow(kidPage);

    await assertKidBlockedFromParentRoutes(kidPage);

    // Code is single-use: trying to redeem it on another browser context fails
    const reuseContext = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
    const reusePage = await reuseContext.newPage();
    try {
      await reusePage.goto('/join');
      await reusePage.getByLabel('6-digit link code').fill(unlockedCode);
      await reusePage.getByRole('button', { name: 'Link device' }).click();
      await expect(reusePage.getByRole('alert')).toBeVisible();
      await expect(reusePage).toHaveURL(/\/join$/);
    } finally {
      await reuseContext.close();
    }
  } finally {
    await kidContext.close();
  }
});

test('locked-to-one-kid link code opens directly into that kid profile with no switcher and blocks parent access', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page);

  const lockedCode = await createKidLinkCode(page, { lockedKidName: 'Sam' });
  await expect(page.getByText(/Locked to Sam/i)).toBeVisible();

  const lockedKidContext = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
  const lockedKidPage = await lockedKidContext.newPage();

  try {
    await lockedKidPage.goto('/join');
    await lockedKidPage.getByLabel('6-digit link code').fill(lockedCode);
    await lockedKidPage.getByRole('button', { name: 'Link device' }).click();

    await lockedKidPage.waitForURL('**/home');
    await expect(lockedKidPage.getByRole('heading', { level: 1, name: 'Hi, Sam!' })).toBeVisible();
    await expect(lockedKidPage.getByTestId('kid-shell')).toHaveAttribute('data-accent', 'forest');
    // Locked-to-one-kid device must not allow switching profiles
    await expect(lockedKidPage.getByRole('button', { name: 'Switch profile' })).toHaveCount(0);
    await expectNoHorizontalOverflow(lockedKidPage);

    await assertKidBlockedFromParentRoutes(lockedKidPage);
  } finally {
    await lockedKidContext.close();
  }
});
