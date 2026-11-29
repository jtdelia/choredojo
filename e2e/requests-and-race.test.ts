import { expect, test } from '@playwright/test';
import {
  completeFirstRunSetup,
  createChoreViaSheet,
  expectMinTapTarget,
  expectNoHorizontalOverflow,
  linkKidDevice,
  resetTestState,
  submitPinInDialog,
  swipeRowHorizontal,
  waitForUndoApprovalCommit
} from './helpers';

test.setTimeout(60_000);

test.beforeEach(async () => {
  await resetTestState();
});

test('First to finish (race) chore blocks sibling until first kid undoes, then sibling can claim it', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  await createChoreViaSheet(page, {
    name: 'Empty dishwasher',
    kidNames: ['Riley', 'Sam'],
    rewardPreset: '$1.00',
    mode: 'race'
  });

  const dailyList = page.getByRole('list', { name: 'Daily chores' });
  await expect(dailyList.getByText('Empty dishwasher')).toBeVisible();
  await expect(dailyList.getByText('First to finish')).toBeVisible();

  const kidDevice = await linkKidDevice(browser, page, {
    unlockKid: { name: 'Riley', pin: '2222' }
  });

  try {
    // 1. Riley sees the First to finish chore and checks it
    const rileyCard = kidDevice.page
      .getByTestId('kid-chore-card')
      .filter({ hasText: 'Empty dishwasher' });
    await expect(rileyCard).toHaveAttribute('data-status', 'due');
    await expect(rileyCard).toContainText('First to finish');

    await kidDevice.page.getByRole('button', { name: 'Check Empty dishwasher' }).click();
    await expect(rileyCard).toHaveAttribute('data-status', 'pending');
    await expect(rileyCard).toContainText('Waiting for approval');

    // 2. Switch to Sam: sees "Riley's on it" and cannot check it
    await kidDevice.page.getByRole('button', { name: 'Switch profile' }).click();
    await kidDevice.page
      .getByRole('dialog', { name: 'Switch profile' })
      .getByRole('button', { name: /Sam/i })
      .click();
    await submitPinInDialog(kidDevice.page, '3333');
    await expect(kidDevice.page.getByRole('heading', { level: 1, name: 'Hi, Sam!' })).toBeVisible();
    await expectNoHorizontalOverflow(kidDevice.page);

    const samCard = kidDevice.page
      .getByTestId('kid-chore-card')
      .filter({ hasText: 'Empty dishwasher' });
    await expect(samCard).toHaveAttribute('data-status', 'taken_by_sibling');
    await expect(samCard).toContainText("Riley's on it");
    await expect(
      kidDevice.page.getByRole('button', { name: 'Check Empty dishwasher' })
    ).toHaveCount(0);

    // Swiping a taken_by_sibling card must do nothing
    await swipeRowHorizontal(kidDevice.page, samCard, 'right');
    await expect(samCard).toHaveAttribute('data-status', 'taken_by_sibling');

    // 3. Switch back to Riley and undo -> reopens for Sam
    await kidDevice.page.getByRole('button', { name: 'Switch profile' }).click();
    await kidDevice.page
      .getByRole('dialog', { name: 'Switch profile' })
      .getByRole('button', { name: /Riley/i })
      .click();
    await submitPinInDialog(kidDevice.page, '2222');
    await expect(
      kidDevice.page.getByRole('heading', { level: 1, name: 'Hi, Riley!' })
    ).toBeVisible();

    await kidDevice.page.getByRole('button', { name: 'Undo Empty dishwasher' }).click();
    await expect(rileyCard).toHaveAttribute('data-status', 'due');

    // 4. Switch to Sam -> Sam can now check it
    await kidDevice.page.getByRole('button', { name: 'Switch profile' }).click();
    await kidDevice.page
      .getByRole('dialog', { name: 'Switch profile' })
      .getByRole('button', { name: /Sam/i })
      .click();
    await submitPinInDialog(kidDevice.page, '3333');
    await expect(kidDevice.page.getByRole('heading', { level: 1, name: 'Hi, Sam!' })).toBeVisible();

    await expect(samCard).toHaveAttribute('data-status', 'due');
    await kidDevice.page.getByRole('button', { name: 'Check Empty dishwasher' }).click();
    await expect(samCard).toHaveAttribute('data-status', 'pending');
    await expect(samCard).toContainText('Waiting for approval');

    // Parent sees Sam's pending completion in /manage/approve
    await page.goto('/manage/approve');
    const approvalCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Empty dishwasher' });
    await expect(approvalCard).toBeVisible();
    await expect(approvalCard).toContainText('Sam');
    await expect(approvalCard).toContainText('First to finish');
  } finally {
    await kidDevice.context.close();
  }
});

test('kid requests: Already did it with edited pay amount, Want to do it converted to chore, and kid cancellation', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });

  try {
    // 1. Kid submits "Already did it" request -> parent approves & pays edited amount
    await kidDevice.page.getByRole('button', { name: /Request/i }).click();
    const requestDialog = kidDevice.page.getByRole('dialog', { name: 'Request a chore' });
    await expect(requestDialog).toBeVisible();
    await expectNoHorizontalOverflow(kidDevice.page);

    await requestDialog.getByRole('radio', { name: /Already did it/i }).click();
    await requestDialog.getByLabel('Chore name').fill('Wash the car');
    await requestDialog.getByLabel(/Suggested amount/i).fill('2.00');
    await expectMinTapTarget(requestDialog.getByRole('button', { name: 'Send request' }));
    await requestDialog.getByRole('button', { name: 'Send request' }).click();
    await expect(requestDialog).toBeHidden();

    const waitingSection = kidDevice.page.getByTestId('waiting-on-parent');
    await expect(waitingSection).toContainText('Wash the car');
    await expect(waitingSection).toContainText('Already did it');
    await expect(waitingSection).toContainText('$2.00');

    await page.goto('/manage/approve');
    const didRequestCard = page
      .locator('article[data-testid^="approval-request-"]')
      .filter({ hasText: 'Wash the car' });
    await expect(didRequestCard).toBeVisible();
    await expect(didRequestCard).toContainText('Asked $2.00');
    await expectNoHorizontalOverflow(page);

    const payAmountInput = didRequestCard.getByLabel('Pay amount');
    await payAmountInput.fill('3.25');

    const approvePayButton = didRequestCard.getByRole('button', { name: /Approve & pay/i });
    await expectMinTapTarget(approvePayButton);

    const payCommit = waitForUndoApprovalCommit(page);
    await approvePayButton.click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Paid Wash the car ($3.25)' })
    ).toBeVisible();
    await payCommit;

    await kidDevice.page.reload();
    const celebrationDialog = kidDevice.page.getByRole('dialog', { name: 'Nice work!' });
    await expect(celebrationDialog).toBeVisible();
    await expect(celebrationDialog).toContainText('Wash the car');
    await expect(celebrationDialog).toContainText('+$3.25');
    await celebrationDialog.getByRole('button', { name: 'Awesome!' }).click();
    await expect(celebrationDialog).toBeHidden();
    await expect(kidDevice.page.getByTestId('tile-balance')).toContainText('$3.25');

    // 2. Kid submits "Want to do it" request -> parent clicks Add as chore -> prefilled editor -> saves -> chore appears on kid /home
    await kidDevice.page.getByRole('button', { name: /Request/i }).click();
    await expect(requestDialog).toBeVisible();
    await requestDialog.getByRole('radio', { name: /Want to do it/i }).click();
    await requestDialog.getByLabel('Chore name').fill('Mow the lawn');
    await requestDialog
      .getByRole('radiogroup', { name: 'Icon curated icons' })
      .getByRole('radio', { name: 'Plant' })
      .click();
    await requestDialog.getByLabel(/Suggested amount/i).fill('5.00');
    await requestDialog.getByRole('button', { name: 'Send request' }).click();
    await expect(requestDialog).toBeHidden();

    await expect(waitingSection).toContainText('Mow the lawn');
    await expect(waitingSection).toContainText('Want to do it');

    await page.goto('/manage/approve');
    const wantRequestCard = page
      .locator('article[data-testid^="approval-request-"]')
      .filter({ hasText: 'Mow the lawn' });
    await expect(wantRequestCard).toBeVisible();

    const addAsChoreLink = wantRequestCard.getByRole('link', { name: /Add as chore/i });
    await expectMinTapTarget(addAsChoreLink);
    await addAsChoreLink.click();

    await page.waitForURL(/\/manage\/chores\?fromRequest=/);
    const prefilledDialog = page.getByRole('dialog', { name: 'Add request as chore' });
    await expect(prefilledDialog).toBeVisible();
    await expect(prefilledDialog.getByRole('checkbox', { name: /Riley/i })).toBeChecked();
    await expect(prefilledDialog.getByLabel(/^Name/i)).toHaveValue('Mow the lawn');
    await expect(
      prefilledDialog
        .getByRole('radiogroup', { name: 'Icon curated icons' })
        .getByRole('radio', { name: 'Plant' })
    ).toBeChecked();
    await expect(prefilledDialog.getByLabel('Reward', { exact: true })).toHaveValue('5.00');
    await expectNoHorizontalOverflow(page);

    const saveFromRequestBtn = prefilledDialog.getByRole('button', { name: 'Add as chore' });
    await expectMinTapTarget(saveFromRequestBtn);

    const convertCommit = waitForUndoApprovalCommit(page);
    await saveFromRequestBtn.click();
    await expect(prefilledDialog).toBeHidden();

    const convertToast = page
      .getByRole('status')
      .filter({ hasText: 'Added "Mow the lawn" as chore' });
    await expect(convertToast).toBeVisible();
    await expectMinTapTarget(convertToast.getByRole('button', { name: /Undo/i }));
    await expectNoHorizontalOverflow(page);
    await convertCommit;

    await expect(page.getByRole('list', { name: 'Daily chores' })).toContainText('Mow the lawn');
    await expect(page.getByRole('button', { name: 'Edit Mow the lawn' })).toBeVisible();

    await kidDevice.page.reload();
    await expect(kidDevice.page.getByTestId('waiting-on-parent')).toHaveCount(0);
    const mowCard = kidDevice.page
      .getByTestId('kid-chore-card')
      .filter({ hasText: 'Mow the lawn' });
    await expect(mowCard).toBeVisible();
    await expect(mowCard).toHaveAttribute('data-status', 'due');
    await expect(mowCard).toContainText('$5.00');

    // 3. Kid submits a request and cancels it while pending
    await kidDevice.page.getByRole('button', { name: /Request/i }).click();
    await expect(requestDialog).toBeVisible();
    await requestDialog.getByLabel('Chore name').fill('Organize garage');
    await requestDialog.getByLabel(/Suggested amount/i).fill('1.50');
    await requestDialog.getByRole('button', { name: 'Send request' }).click();
    await expect(requestDialog).toBeHidden();

    await expect(waitingSection).toContainText('Organize garage');
    const cancelBtn = kidDevice.page.getByRole('button', {
      name: 'Cancel request Organize garage'
    });
    await expectMinTapTarget(cancelBtn);
    await cancelBtn.click();

    await expect(kidDevice.page.getByTestId('waiting-on-parent')).toHaveCount(0);
    await page.goto('/manage/approve');
    await expect(page.getByText('All caught up')).toBeVisible();
  } finally {
    await kidDevice.context.close();
  }
});

test('celebrations off switch suppresses celebration sheet while still updating balance, with valid mobile tap targets and zero overflow', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  await createChoreViaSheet(page, {
    name: 'Make bed',
    kidNames: ['Riley'],
    rewardPreset: '$0.25'
  });

  // Verify /manage/chores mobile quality
  await expectNoHorizontalOverflow(page);
  await expectMinTapTarget(page.getByRole('button', { name: '+ Add chore' }));
  await expectMinTapTarget(page.getByRole('button', { name: 'Edit Make bed' }));
  await expectMinTapTarget(page.getByRole('switch', { name: 'Enable Make bed' }));

  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });

  try {
    // Kid turns celebrations off
    await expectNoHorizontalOverflow(kidDevice.page);
    const celebrationsSwitch = kidDevice.page.getByRole('switch', { name: 'Celebrations' });
    await expectMinTapTarget(celebrationsSwitch);
    await expect(celebrationsSwitch).toHaveAttribute('aria-checked', 'true');

    await celebrationsSwitch.click();
    await expect(celebrationsSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(kidDevice.page.getByText('Celebration sheets are off.')).toBeVisible();

    // Kid checks Make bed
    await kidDevice.page.getByRole('button', { name: 'Check Make bed' }).click();
    const bedCard = kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Make bed' });
    await expect(bedCard).toHaveAttribute('data-status', 'pending');

    // Parent approves Make bed on /manage/approve
    await page.goto('/manage/approve');
    await expectNoHorizontalOverflow(page);
    const approvalCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Make bed' });
    const approveBtn = approvalCard.getByRole('button', { name: /Approve \$0\.25/i });
    await expectMinTapTarget(approveBtn);

    const commitPromise = waitForUndoApprovalCommit(page);
    await approveBtn.click();
    await commitPromise;

    // Kid reloads /home -> balance updates to $0.25 WITHOUT opening Celebration sheet
    await kidDevice.page.reload();
    await expectNoHorizontalOverflow(kidDevice.page);
    await expect(kidDevice.page.getByTestId('tile-balance')).toContainText('$0.25');
    await expect(kidDevice.page.getByTestId('tile-balance')).toContainText('Today +$0.25');
    await expect(bedCard).toHaveAttribute('data-status', 'approved');
    await expect(bedCard).toContainText('Earned $0.25');
    await expect(kidDevice.page.getByRole('dialog')).toHaveCount(0);
  } finally {
    await kidDevice.context.close();
  }
});

test('Add as chore 5-second undo toast cancellation leaves want request pending with zero server writes', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });

  try {
    await kidDevice.page.getByRole('button', { name: /Request/i }).click();
    const requestDialog = kidDevice.page.getByRole('dialog', { name: 'Request a chore' });
    await expect(requestDialog).toBeVisible();
    await requestDialog.getByRole('radio', { name: /Want to do it/i }).click();
    await requestDialog.getByLabel('Chore name').fill('Wash windows');
    await requestDialog.getByLabel(/Suggested amount/i).fill('2.50');
    await requestDialog.getByRole('button', { name: 'Send request' }).click();
    await expect(requestDialog).toBeHidden();

    await page.goto('/manage/approve');
    const wantCard = page
      .locator('article[data-testid^="approval-request-"]')
      .filter({ hasText: 'Wash windows' });
    await wantCard.getByRole('link', { name: /Add as chore/i }).click();
    await page.waitForURL(/\/manage\/chores\?fromRequest=/);

    const prefilledDialog = page.getByRole('dialog', { name: 'Add request as chore' });
    await expect(prefilledDialog).toBeVisible();

    let apiCalls = 0;
    const trackRequest = (req: { url: () => string; method: () => string }) => {
      if (req.url().includes('/api/approvals') && req.method() === 'POST') {
        apiCalls += 1;
      }
    };
    page.on('request', trackRequest);

    try {
      await prefilledDialog.getByRole('button', { name: 'Add as chore' }).click();
      await expect(prefilledDialog).toBeHidden();

      const undoToast = page
        .getByRole('status')
        .filter({ hasText: 'Added "Wash windows" as chore' });
      await expect(undoToast).toBeVisible();
      await expectMinTapTarget(undoToast.getByRole('button', { name: /Undo/i }));
      await undoToast.getByRole('button', { name: /Undo/i }).click();

      await expect(undoToast).toBeHidden();
      expect(apiCalls).toBe(0);
    } finally {
      page.off('request', trackRequest);
    }

    await expect(page.getByText('No chores yet')).toBeVisible();
    await page.goto('/manage/approve');
    await expect(
      page.locator('article[data-testid^="approval-request-"]').filter({ hasText: 'Wash windows' })
    ).toBeVisible();

    await kidDevice.page.reload();
    await expect(kidDevice.page.getByTestId('waiting-on-parent')).toContainText('Wash windows');
  } finally {
    await kidDevice.context.close();
  }
});

test('parent can toggle kid celebrations off and on from /family', async ({ browser, page }) => {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  await createChoreViaSheet(page, {
    name: 'Tidy desk',
    kidNames: ['Riley'],
    rewardPreset: '$0.50'
  });

  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });

  try {
    await page.goto('/family');
    await expectNoHorizontalOverflow(page);

    const parentCelebrationsSwitch = page.getByRole('switch', { name: 'Celebrations for Riley' });
    await expectMinTapTarget(parentCelebrationsSwitch);
    await expect(parentCelebrationsSwitch).toHaveAttribute('aria-checked', 'true');

    await parentCelebrationsSwitch.click();
    await expect(parentCelebrationsSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByText('Turned celebrations off for Riley.')).toBeVisible();

    await kidDevice.page.reload();
    await kidDevice.page.getByRole('button', { name: 'Check Tidy desk' }).click();
    await expect(
      kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Tidy desk' })
    ).toHaveAttribute('data-status', 'pending');

    await page.goto('/manage/approve');
    const approvalCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Tidy desk' });
    const commitPromise = waitForUndoApprovalCommit(page);
    await approvalCard.getByRole('button', { name: /Approve \$0\.50/i }).click();
    await commitPromise;

    await kidDevice.page.reload();
    await expect(kidDevice.page.getByTestId('tile-balance')).toContainText('$0.50');
    await expect(kidDevice.page.getByRole('dialog')).toHaveCount(0);

    await page.goto('/family');
    await parentCelebrationsSwitch.click();
    await expect(parentCelebrationsSwitch).toHaveAttribute('aria-checked', 'true');
  } finally {
    await kidDevice.context.close();
  }
});
