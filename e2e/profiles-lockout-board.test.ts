import { expect, test } from '@playwright/test';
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

test('kid device switches siblings with PIN, triggers 5-attempt lockout, and parent resets PIN on /family', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page);
  const code = await createKidLinkCode(page);

  const kidContext = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
  const kidPage = await kidContext.newPage();

  try {
    // Link unlocked kid device and open Riley
    await kidPage.goto('/join');
    await kidPage.getByLabel('6-digit link code').fill(code);
    await kidPage.getByRole('button', { name: 'Link device' }).click();
    await kidPage.waitForURL('**/home');

    await kidPage.getByRole('button', { name: /Riley/i }).click();
    await submitPinInDialog(kidPage, '2222');
    await expect(kidPage.getByRole('heading', { level: 1, name: 'Hi, Riley!' })).toBeVisible();
    await expect(kidPage.getByTestId('kid-shell')).toHaveAttribute('data-accent', 'ocean');

    // Switch from Riley to Sam with Sam's PIN
    await kidPage.getByRole('button', { name: 'Switch profile' }).click();
    await kidPage
      .getByRole('dialog', { name: 'Switch profile' })
      .getByRole('button', { name: /Sam/i })
      .click();
    await submitPinInDialog(kidPage, '3333');

    await expect(kidPage.getByRole('heading', { level: 1, name: 'Hi, Sam!' })).toBeVisible();
    await expect(kidPage.getByTestId('kid-shell')).toHaveAttribute('data-accent', 'forest');

    // Attempt to switch back to Riley with 5 wrong PINs to trigger temporary lockout
    await kidPage.getByRole('button', { name: 'Switch profile' }).click();
    await kidPage
      .getByRole('dialog', { name: 'Switch profile' })
      .getByRole('button', { name: /Riley/i })
      .click();

    const pinDialog = kidPage.getByRole('dialog', { name: /Enter PIN for Riley/i });
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await submitPinInDialog(kidPage, '9999');
      const remaining = 5 - attempt;
      await expect(pinDialog.getByRole('alert')).toContainText(
        new RegExp(`Incorrect PIN\\. ${remaining} attempt`, 'i')
      );
    }

    // 5th wrong attempt triggers 5-minute lockout
    await submitPinInDialog(kidPage, '9999');
    await expect(pinDialog.getByRole('alert')).toContainText(
      /Too many wrong PIN attempts\. Try again in 5 minutes/i
    );
    await expect(pinDialog.getByLabel('PIN', { exact: true })).toBeDisabled();
    await pinDialog.getByRole('button', { name: 'Close PIN sheet' }).click();

    // Parent reloads /family, sees Riley's failed attempts/lockout, and resets Riley's PIN
    await page.reload();
    const membersList = page.getByRole('list', { name: 'Active family members' });
    const rileyRow = membersList.locator('li', { hasText: 'Riley' });
    await expect(rileyRow).toContainText(/PIN locked.*5 failed attempts/i);

    await rileyRow.getByRole('button', { name: 'Edit Riley' }).click();
    const editDialog = page.getByRole('dialog', { name: 'Edit Riley' });
    await expect(editDialog.getByRole('heading', { name: 'Edit Riley' })).toBeVisible();
    await editDialog.getByLabel(/Reset PIN/i).fill('5555');
    await editDialog.getByRole('button', { name: 'Save changes' }).click();

    await expect(page.getByRole('status')).toContainText(/Updated Riley and reset their PIN/i);
    await expect(rileyRow).toContainText(/PIN set · 0 failed attempts/i);

    // Kid device refreshes and unlocks Riley with the newly reset PIN
    await kidPage.reload();
    await kidPage.getByRole('button', { name: 'Switch profile' }).click();
    await kidPage
      .getByRole('dialog', { name: 'Switch profile' })
      .getByRole('button', { name: /Riley/i })
      .click();
    await submitPinInDialog(kidPage, '5555');

    await expect(kidPage.getByRole('heading', { level: 1, name: 'Hi, Riley!' })).toBeVisible();
    await expect(kidPage.getByTestId('kid-shell')).toHaveAttribute('data-accent', 'ocean');
  } finally {
    await kidContext.close();
  }
});

test('marking a device as a Family board replaces the parent session and requires parent PIN to unlock parent access', async ({
  page
}) => {
  await completeFirstRunSetup(page);

  await page.goto('/family');
  await expect(page.getByRole('heading', { level: 1, name: 'Family settings' })).toBeVisible();

  await page.getByLabel(/Board name/i).fill('Kitchen tablet');
  await page.getByRole('button', { name: 'Mark this device as a Family board' }).click();

  // Replaces parent session and opens /board
  await page.waitForURL('**/board');
  await assertNoFirebaseClientCredentialsPersisted(page);
  await expect(page.getByText('Family board', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'The Tanaka Family' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Riley' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Sam' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Parent screens and export are blocked while board is locked
  await page.goto('/family');
  await page.waitForURL('**/board');
  await page.goto('/manage/approve');
  await page.waitForURL('**/board');

  const lockedExportRes = await page.request.get('/family/export');
  expect(lockedExportRes.status()).toBe(403);

  // Kid can open their profile with their PIN and return to /board
  await page.getByRole('button', { name: 'Open Riley' }).click();
  await submitPinInDialog(page, '2222');
  await page.waitForURL('**/home');
  await expect(page.getByRole('heading', { level: 1, name: 'Hi, Riley!' })).toBeVisible();
  await expect(page.getByText(/Family board returns automatically/i)).toBeVisible();

  await page.getByRole('button', { name: 'Board' }).click();
  await page.waitForURL('**/board');

  // Parent unlock requires parent PIN (wrong PIN rejected, right PIN unlocks parent nav)
  await page.getByRole('button', { name: 'Parent unlock' }).click();
  await submitPinInDialog(page, '0000');
  await expect(
    page.getByRole('dialog', { name: /^Enter PIN for /i }).getByRole('alert')
  ).toContainText(/Incorrect PIN/i);

  await submitPinInDialog(page, '1234');
  await page.waitForURL('**/manage/approve');
  await expect(page.getByText(/Family board · Parent unlocked/i)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible();

  // Parent settings are accessible again while unlocked
  await page
    .getByRole('navigation', { name: 'Parent mobile navigation' })
    .getByRole('link', { name: 'Family' })
    .click();
  await page.waitForURL('**/family');
  await expect(page.getByRole('heading', { level: 1, name: 'Family settings' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Linked devices' })).toContainText(/Kitchen tablet/i);
});
