import { expect, test } from '@playwright/test';
import {
  completeFirstRunSetup,
  E2E_PARENT_EMAIL,
  E2E_UNALLOWED_EMAIL,
  expectNoHorizontalOverflow,
  resetTestState,
  signInParentViaEmulator
} from './helpers';

test.beforeEach(async () => {
  await resetTestState();
});

test('unallowlisted Google account is rejected on /login', async ({ page }) => {
  await signInParentViaEmulator(page, { email: E2E_UNALLOWED_EMAIL, name: 'Stranger' });

  await expect(page.getByRole('alert')).toContainText(/not on the family parent allowlist/i);
  await expect(page).toHaveURL(/\/login$/);
  await expectNoHorizontalOverflow(page);
});

test('allowlisted parent completes 4-step /setup wizard and /setup becomes unreachable afterward', async ({
  page
}) => {
  await completeFirstRunSetup(page, {
    parentEmail: E2E_PARENT_EMAIL,
    familyName: 'The Tanaka Family',
    timezone: 'America/Los_Angeles',
    parentName: 'Alex',
    parentColorLabel: 'Ember',
    parentAvatarLabel: 'Dojo uniform',
    parentPin: '1234',
    selectAllStarterChores: true
  });

  // Lands in parent navigation with Approvals, Chores, and Family tabs
  await expect(page).toHaveURL(/\/manage\/approve$/);
  await expect(page.getByText('The Tanaka Family')).toBeVisible();
  const mobileNav = page.getByRole('navigation', { name: 'Parent mobile navigation' });
  await expect(mobileNav.getByRole('link', { name: 'Approve' })).toHaveAttribute(
    'aria-current',
    'page'
  );
  await expect(mobileNav.getByRole('link', { name: 'Chores' })).toBeVisible();
  await expect(mobileNav.getByRole('link', { name: 'Family' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // /setup is unreachable once the family exists
  await page.goto('/setup');
  await page.waitForURL('**/manage/approve');
  await expect(page.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible();

  // Verify POST /setup is also denied with 403
  const postSetupRes = await page.request.post('/setup', {
    form: { familyName: 'Overwrite Attempt' }
  });
  expect(postSetupRes.status()).toBe(403);

  // Verify created family details, parent, and both kids appear on /family
  await mobileNav.getByRole('link', { name: 'Family' }).click();
  await page.waitForURL('**/family');
  await expect(page.getByRole('heading', { level: 1, name: 'Family settings' })).toBeVisible();
  await expect(page.getByText('The Tanaka Family').first()).toBeVisible();
  await expect(page.getByLabel('Family IANA time zone')).toHaveValue('America/Los_Angeles');

  const membersList = page.getByRole('list', { name: 'Active family members' });
  await expect(membersList.getByText('Alex', { exact: true })).toBeVisible();
  await expect(membersList.getByText('Riley', { exact: true })).toBeVisible();
  await expect(membersList.getByText('Sam', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Verify sign out and re-sign-in via emulator lands directly in parent nav (not /setup)
  await page.getByRole('button', { name: /Switch profile/i }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL('**/login');

  await signInParentViaEmulator(page, { email: E2E_PARENT_EMAIL, name: 'Alex' });
  await page.waitForURL('**/manage/approve');
  await expect(page.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible();
});
