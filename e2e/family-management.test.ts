import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  completeFirstRunSetup,
  createKidLinkCode,
  expectNoHorizontalOverflow,
  MOBILE_CONTEXT_OPTIONS,
  resetTestState
} from './helpers';

test.beforeEach(async () => {
  await resetTestState();
});

test('parent manages kids (add, edit, archive, permanent delete), updates settings, revokes a kid device, and downloads JSON export', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page);
  await page.goto('/family');
  await expect(page.getByRole('heading', { level: 1, name: 'Family settings' })).toBeVisible();

  const activeList = page.getByRole('list', { name: 'Active family members' });

  // 1. Add a kid
  await page.getByRole('button', { name: 'Add kid' }).click();
  const addDialog = page.getByRole('dialog', { name: 'Add a kid' });
  await expect(addDialog.getByRole('heading', { name: 'Add a kid' })).toBeVisible();
  await addDialog.getByLabel('Name', { exact: true }).fill('Jordan');
  await addDialog.getByLabel(/Age/i).fill('11');
  await addDialog.locator('label', { hasText: 'Berry' }).click();
  await addDialog.getByRole('button', { name: 'Choose 🎸 avatar' }).click();
  await addDialog.getByLabel(/^PIN/i).fill('4444');
  await addDialog.getByRole('button', { name: 'Add kid' }).click();

  await expect(page.getByRole('status')).toContainText(/Added Jordan/i);
  await expect(activeList.locator('li', { hasText: 'Jordan' })).toContainText('Kid · Age 11');

  // 2. Edit the kid
  await activeList.getByRole('button', { name: 'Edit Jordan' }).click();
  const editDialog = page.getByRole('dialog', { name: 'Edit Jordan' });
  await expect(editDialog.getByRole('heading', { name: 'Edit Jordan' })).toBeVisible();
  await editDialog.getByLabel('Name', { exact: true }).fill('Jordy');
  await editDialog.getByLabel(/Age/i).fill('12');
  await editDialog.locator('label', { hasText: 'Teal' }).click();
  await editDialog.getByRole('button', { name: 'Save changes' }).click();

  await expect(page.getByRole('status')).toContainText(/Updated Jordy/i);
  await expect(activeList.locator('li', { hasText: 'Jordy' })).toContainText('Kid · Age 12');
  await expect(activeList.locator('li', { hasText: 'Jordan' })).toHaveCount(0);

  // 3. Archive the kid
  await activeList.getByRole('button', { name: 'Archive Jordy' }).click();
  await expect(page.getByRole('status')).toContainText(/Archived Jordy/i);
  await expect(activeList.locator('li', { hasText: 'Jordy' })).toHaveCount(0);

  const archivedList = page.getByRole('list', { name: 'Archived family members' });
  await expect(archivedList.locator('li', { hasText: 'Jordy' })).toBeVisible();

  // 4. Permanently delete the archived kid
  await archivedList.getByRole('button', { name: 'Delete Jordy permanently' }).click();
  const deleteDialog = page.getByRole('dialog', { name: 'Delete Jordy permanently?' });
  await expect(
    deleteDialog.getByRole('heading', { name: 'Delete Jordy permanently?' })
  ).toBeVisible();
  await deleteDialog.getByRole('button', { name: 'Delete permanently' }).click();

  await expect(page.getByRole('status')).toContainText(/Permanently deleted kid/i);
  await expect(page.getByRole('list', { name: 'Archived family members' })).toHaveCount(0);
  await expect(activeList.locator('li', { hasText: 'Jordy' })).toHaveCount(0);

  // 5. Update family time zone and belt ladder
  await page.getByLabel(/Filter time zones/i).fill('America/New_York');
  await page.getByLabel('Family IANA time zone').selectOption('America/New_York');
  await page.getByRole('button', { name: 'Save time zone' }).click();
  await expect(page.getByRole('status')).toContainText(/America\/New_York/i);

  await page.getByLabel('Yellow belt perfect days').fill('5');
  await page.getByRole('button', { name: 'Save belt ladder' }).click();
  await expect(page.getByRole('status')).toContainText(/Updated belt ladder thresholds/i);

  await page.reload();
  await expect(page.getByLabel('Family IANA time zone')).toHaveValue('America/New_York');
  await expect(page.getByLabel('Yellow belt perfect days')).toHaveValue('5');

  // 6. Link a kid device and revoke it from Family settings
  const code = await createKidLinkCode(page, { lockedKidName: 'Riley' });

  const kidContext = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
  const kidPage = await kidContext.newPage();

  try {
    await kidPage.goto('/join');
    await kidPage.getByLabel('6-digit link code').fill(code);
    await kidPage.getByRole('button', { name: 'Link device' }).click();
    await kidPage.waitForURL('**/home');
    await expect(kidPage.getByRole('heading', { level: 1, name: 'Hi, Riley!' })).toBeVisible();

    // Parent refreshes /family and revokes the linked kid device
    await page.reload();
    const devicesList = page.getByRole('list', { name: 'Linked devices' });
    const kidDeviceRow = devicesList.locator('li', { hasText: 'Locked to Riley' });
    await expect(kidDeviceRow).toBeVisible();
    await kidDeviceRow.getByRole('button', { name: 'Revoke Kid device' }).click();

    await expect(page.getByRole('status')).toContainText(/Revoked device session/i);
    await expect(devicesList.locator('li', { hasText: 'Locked to Riley' })).toHaveCount(0);

    // Revoked kid device immediately loses access on next navigation
    await kidPage.goto('/home');
    await kidPage.waitForURL('**/login');
    await expect(kidPage.getByRole('heading', { level: 1, name: 'ChoreDojo' })).toBeVisible();
  } finally {
    await kidContext.close();
  }

  // 7. Download JSON export and verify payload content & absence of secret hashes
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: /Download family data/i }).click()
  ]);

  expect(download.suggestedFilename()).toBe('choredojo-family-export.json');
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();

  const rawJson = readFileSync(downloadPath!, 'utf8');
  const parsed = JSON.parse(rawJson) as {
    family: {
      name: string;
      timezone: string;
      beltLadder: Array<{ id: string; minPerfectDays: number }>;
    };
    members: Array<{ name: string; role: string }>;
    chores: unknown[];
    habits: unknown[];
  };

  expect(parsed.family.name).toBe('The Tanaka Family');
  expect(parsed.family.timezone).toBe('America/New_York');
  expect(parsed.family.beltLadder.find((step) => step.id === 'yellow')?.minPerfectDays).toBe(5);
  expect(parsed.members.map((m) => m.name).sort()).toEqual(['Alex', 'Riley', 'Sam']);
  expect(parsed.chores.length).toBeGreaterThan(0);
  expect(parsed.habits.length).toBeGreaterThan(0);

  // Secret hashes must never appear in the exported JSON
  expect(rawJson).not.toContain('pinHash');
  expect(rawJson).not.toContain('tokenHash');
  expect(rawJson).not.toContain('codeHash');

  await expectNoHorizontalOverflow(page);
});
