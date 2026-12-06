import { expect, test } from '@playwright/test';
import {
  completeFirstRunSetup,
  createChoreViaSheet,
  expectMinTapTarget,
  expectNoHorizontalOverflow,
  linkKidDevice,
  resetTestState,
  swipeRowHorizontal,
  waitForUndoApprovalCommit
} from './helpers';

test.setTimeout(60_000);

test.beforeEach(async () => {
  await resetTestState();
});

test('Phase 2 core loop: parent adds chore, kid swipes done, parent swipes approve, kid sees celebration and updated balance', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });

  try {
    // 1. Parent adds a chore on /manage/chores using bottom-sheet editor + reward preset
    const parentMobileNav = page.getByRole('navigation', { name: 'Parent mobile navigation' });
    await parentMobileNav.getByRole('link', { name: 'Chores' }).click();
    await page.waitForURL('**/manage/chores');
    await expect(page.getByRole('heading', { level: 1, name: 'Chores' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectMinTapTarget(page.getByRole('button', { name: '+ Add chore' }));

    await createChoreViaSheet(page, {
      name: 'Feed the dog',
      kidNames: ['Riley'],
      rewardPreset: '$0.75'
    });

    const dailyList = page.getByRole('list', { name: 'Daily chores' });
    await expect(dailyList.getByText('Feed the dog')).toBeVisible();
    await expect(dailyList.getByText('$0.75')).toBeVisible();

    const editButton = page.getByRole('button', { name: 'Edit Feed the dog' });
    const enableSwitch = page.getByRole('switch', { name: 'Enable Feed the dog' });
    await expectMinTapTarget(editButton);
    await expectMinTapTarget(enableSwitch);
    await expectNoHorizontalOverflow(page);

    // 2. Kid opens /home on linked Kid device and swipes right to mark chore done
    await kidDevice.page.reload();
    await expect(
      kidDevice.page.getByRole('heading', { level: 1, name: 'Hi, Riley!' })
    ).toBeVisible();
    await expectNoHorizontalOverflow(kidDevice.page);

    const balanceTile = kidDevice.page.getByTestId('tile-balance');
    await expect(balanceTile).toContainText('$0.00');
    await expectMinTapTarget(kidDevice.page.getByRole('button', { name: /Request/i }));
    await expectMinTapTarget(kidDevice.page.getByRole('switch', { name: 'Celebrations' }));

    const choreCard = kidDevice.page
      .getByTestId('kid-chore-card')
      .filter({ hasText: 'Feed the dog' });
    await expect(choreCard).toHaveAttribute('data-status', 'due');
    await expectMinTapTarget(kidDevice.page.getByRole('button', { name: 'Check Feed the dog' }));

    await swipeRowHorizontal(kidDevice.page, choreCard, 'right');

    await expect(choreCard).toHaveAttribute('data-status', 'pending');
    await expect(choreCard).toContainText('Waiting for approval');
    await expectMinTapTarget(kidDevice.page.getByRole('button', { name: 'Undo Feed the dog' }));

    // 3. Parent sees pending badge count 1 on Approve tab, opens /manage/approve, swipes right to approve
    await page.reload();
    const approveBadge = page.getByTestId('approvals-mobile-nav-badge');
    await expect(approveBadge).toBeVisible();
    await expect(approveBadge).toContainText('1');

    await parentMobileNav.getByRole('link', { name: /Approve/i }).click();
    await page.waitForURL('**/manage/approve');
    await expect(page.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const approvalCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Feed the dog' });
    await expect(approvalCard).toBeVisible();
    await expect(approvalCard).toContainText('Riley');
    await expect(approvalCard).toContainText('$0.75');

    await expectMinTapTarget(page.getByRole('button', { name: /Approve all/i }));
    await expectMinTapTarget(approvalCard.getByRole('button', { name: /Approve \$0\.75/i }));
    await expectMinTapTarget(approvalCard.getByRole('button', { name: /Send back/i }));

    const commitPromise = waitForUndoApprovalCommit(page);
    await swipeRowHorizontal(page, approvalCard, 'right');

    const undoToast = page.getByRole('status').filter({ hasText: 'Approved Feed the dog ($0.75)' });
    await expect(undoToast).toBeVisible();
    await expectMinTapTarget(undoToast.getByRole('button', { name: 'Undo' }));
    await expect(page.getByText('All caught up')).toBeVisible();

    await commitPromise;
    await expect(page.getByTestId('approvals-mobile-nav-badge')).toHaveCount(0);

    // 4. Kid reloads /home, sees Celebration sheet (old -> new balance), dismisses, verifies updated Balance tile & no repeat
    await kidDevice.page.reload();

    const celebrationDialog = kidDevice.page.getByRole('dialog', { name: 'Nice work!' });
    await expect(celebrationDialog).toBeVisible();
    await expect(celebrationDialog).toContainText('Balance updated');
    await expect(celebrationDialog).toContainText('Was $0.00');
    await expect(celebrationDialog).toContainText('+$0.75');
    await expect(celebrationDialog).toContainText('$0.75');
    await expect(celebrationDialog).toContainText('Feed the dog');
    await expectNoHorizontalOverflow(kidDevice.page);

    const awesomeButton = celebrationDialog.getByRole('button', { name: 'Awesome!' });
    await expectMinTapTarget(awesomeButton);
    await awesomeButton.click();
    await expect(celebrationDialog).toBeHidden();

    await expect(balanceTile).toContainText('$0.75');
    await expect(balanceTile).toContainText('Today +$0.75');
    await expect(choreCard).toHaveAttribute('data-status', 'approved');
    await expect(choreCard).toContainText('Earned $0.75');

    // Reloading /home must NOT re-open the dismissed Celebration sheet
    await kidDevice.page.reload();
    await expect(balanceTile).toContainText('$0.75');
    await expect(kidDevice.page.getByRole('dialog')).toHaveCount(0);
  } finally {
    await kidDevice.context.close();
  }
});

test('5-second undo toast cancellation restores item to pending queue without changing kid balance', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  await createChoreViaSheet(page, {
    name: 'Water plants',
    kidNames: ['Riley'],
    rewardPreset: '$0.50'
  });

  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });

  try {
    await kidDevice.page.getByRole('button', { name: 'Check Water plants' }).click();
    const choreCard = kidDevice.page
      .getByTestId('kid-chore-card')
      .filter({ hasText: 'Water plants' });
    await expect(choreCard).toHaveAttribute('data-status', 'pending');

    await page.goto('/manage/approve');
    const approvalCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Water plants' });
    await expect(approvalCard).toBeVisible();

    let approvalApiCalls = 0;
    const trackRequest = (req: { url: () => string; method: () => string }) => {
      if (req.url().includes('/api/approvals') && req.method() === 'POST') {
        approvalApiCalls += 1;
      }
    };
    page.on('request', trackRequest);

    try {
      await swipeRowHorizontal(page, approvalCard, 'right');

      const undoToast = page
        .getByRole('status')
        .filter({ hasText: 'Approved Water plants ($0.50)' });
      await expect(undoToast).toBeVisible();
      await expect(approvalCard).toBeHidden();

      await undoToast.getByRole('button', { name: 'Undo' }).click();

      await expect(undoToast).toBeHidden();
      await expect(approvalCard).toBeVisible();
      await expect(page.getByTestId('approvals-mobile-nav-badge')).toContainText('1');
      expect(approvalApiCalls).toBe(0);
    } finally {
      page.off('request', trackRequest);
    }

    // Verify server state and kid balance remained completely unchanged
    await kidDevice.page.reload();
    await expect(kidDevice.page.getByTestId('tile-balance')).toContainText('$0.00');
    await expect(choreCard).toHaveAttribute('data-status', 'pending');
    await expect(kidDevice.page.getByRole('dialog')).toHaveCount(0);
  } finally {
    await kidDevice.context.close();
  }
});

test('send back with reason, kid redo, and Approve all (leaving unrelated requests pending)', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  await createChoreViaSheet(page, {
    name: 'Sweep porch',
    kidNames: ['Riley'],
    rewardPreset: '$0.50'
  });
  await createChoreViaSheet(page, {
    name: 'Take out trash',
    kidNames: ['Riley'],
    rewardPreset: '$0.75'
  });

  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });

  try {
    // Kid checks both chores AND creates an unrelated pending request
    await kidDevice.page.getByRole('button', { name: 'Check Sweep porch' }).click();
    await expect(
      kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Sweep porch' })
    ).toHaveAttribute('data-status', 'pending');

    await kidDevice.page.getByRole('button', { name: 'Check Take out trash' }).click();
    await expect(
      kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Take out trash' })
    ).toHaveAttribute('data-status', 'pending');

    await kidDevice.page.getByRole('button', { name: /Request/i }).click();
    const requestDialog = kidDevice.page.getByRole('dialog', { name: 'Request a chore' });
    await requestDialog.getByRole('radio', { name: /Already did it/i }).click();
    await requestDialog.getByLabel('Chore name').fill('Clean bike');
    await requestDialog
      .getByRole('group', { name: 'Amount presets' })
      .getByRole('button', { name: '$1.00', exact: true })
      .click();
    await requestDialog.getByRole('button', { name: 'Send request' }).click();
    await expect(requestDialog).toBeHidden();

    // Parent swipes left on Sweep porch to open Send back sheet and sends back with reason
    await page.goto('/manage/approve');
    await expect(page.getByTestId('approvals-mobile-nav-badge')).toContainText('3');

    const sweepCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Sweep porch' });
    await expect(sweepCard).toBeVisible();

    await swipeRowHorizontal(page, sweepCard, 'left');

    const sendBackDialog = page.getByRole('dialog', { name: 'Send chore back' });
    await expect(sendBackDialog).toBeVisible();
    await sendBackDialog.getByLabel(/^Reason/i).fill('Please sweep the steps too');

    const sendBackCommit = waitForUndoApprovalCommit(page);
    await sendBackDialog.getByRole('button', { name: 'Send back' }).click();
    await expect(sendBackDialog).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Sent back Sweep porch' })
    ).toBeVisible();
    await sendBackCommit;

    // Kid reloads /home, sees send-back reason, and redoes Sweep porch
    await kidDevice.page.reload();
    const kidSweepCard = kidDevice.page
      .getByTestId('kid-chore-card')
      .filter({ hasText: 'Sweep porch' });
    await expect(kidSweepCard).toHaveAttribute('data-status', 'sent_back');
    await expect(kidSweepCard).toContainText('Sent back: Please sweep the steps too');

    await kidDevice.page.getByRole('button', { name: 'Check Sweep porch again' }).click();
    await expect(kidSweepCard).toHaveAttribute('data-status', 'pending');

    // Parent reloads /manage/approve and uses Approve all (2 completions = $1.25)
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Completions (2)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Requests (1)' })).toBeVisible();

    const approveAllCommit = waitForUndoApprovalCommit(page);
    await page.getByRole('button', { name: 'Approve all (2 · $1.25)' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Approved 2 chores ($1.25)' })
    ).toBeVisible();
    await approveAllCommit;

    // Completions are cleared, but the unrelated request MUST remain pending
    await expect(page.getByRole('heading', { name: /Completions/i })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Requests (1)' })).toBeVisible();
    await expect(
      page.locator('article[data-testid^="approval-request-"]').filter({ hasText: 'Clean bike' })
    ).toBeVisible();
    await expect(page.getByTestId('approvals-mobile-nav-badge')).toContainText('1');

    // Kid sees celebration for both approved chores and updated $1.25 balance
    await kidDevice.page.reload();
    const celebrationDialog = kidDevice.page.getByRole('dialog', { name: 'Nice work!' });
    await expect(celebrationDialog).toBeVisible();
    await expect(celebrationDialog).toContainText('Was $0.00');
    await expect(celebrationDialog).toContainText('+$1.25');
    await celebrationDialog.getByRole('button', { name: 'Awesome!' }).click();

    await expect(kidDevice.page.getByTestId('tile-balance')).toContainText('$1.25');
  } finally {
    await kidDevice.context.close();
  }
});

test('stacked undo toasts keep all Undo buttons accessible, Approve all only approves captured items, and failed deferred commit surfaces banner after navigation', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  await createChoreViaSheet(page, {
    name: 'Make bed',
    kidNames: ['Riley'],
    rewardPreset: '$0.25'
  });
  await createChoreViaSheet(page, {
    name: 'Feed pet',
    kidNames: ['Riley'],
    rewardPreset: '$0.50'
  });
  await createChoreViaSheet(page, {
    name: 'Water plants',
    kidNames: ['Riley'],
    rewardPreset: '$0.75'
  });

  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });

  try {
    await kidDevice.page.getByRole('button', { name: 'Check Make bed' }).click();
    await expect(
      kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Make bed' })
    ).toHaveAttribute('data-status', 'pending');
    await kidDevice.page.getByRole('button', { name: 'Check Feed pet' }).click();
    await expect(
      kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Feed pet' })
    ).toHaveAttribute('data-status', 'pending');

    await page.goto('/manage/approve');
    const makeBedCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Make bed' });
    const feedPetCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Feed pet' });
    await expect(makeBedCard).toBeVisible();
    await expect(feedPetCard).toBeVisible();

    // 1. Act on two items in quick succession -> BOTH Undo toasts & buttons remain visible
    await makeBedCard.getByRole('button', { name: /Approve \$0\.25/i }).click();
    await feedPetCard.getByRole('button', { name: /Approve \$0\.50/i }).click();

    const makeBedToast = page.getByRole('status').filter({ hasText: 'Approved Make bed ($0.25)' });
    const feedPetToast = page.getByRole('status').filter({ hasText: 'Approved Feed pet ($0.50)' });
    await expect(makeBedToast).toBeVisible();
    await expect(feedPetToast).toBeVisible();
    await expectMinTapTarget(makeBedToast.getByRole('button', { name: /Undo/i }));
    await expectMinTapTarget(feedPetToast.getByRole('button', { name: /Undo/i }));
    await expectNoHorizontalOverflow(page);

    // Undo the EARLIER item (Make bed) while letting Feed pet commit
    const feedPetCommit = waitForUndoApprovalCommit(page);
    await makeBedToast.getByRole('button', { name: /Undo/i }).click();
    await expect(makeBedToast).toBeHidden();
    await expect(makeBedCard).toBeVisible();
    await expect(feedPetToast).toBeVisible();
    await feedPetCommit;

    // 2. Queue Send back on Make bed, then click Approve all -> approves ONLY Water plants (not Make bed)
    await kidDevice.page.getByRole('button', { name: 'Check Water plants' }).click();
    await expect(
      kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Water plants' })
    ).toHaveAttribute('data-status', 'pending');
    await page.reload();

    const waterPlantsCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Water plants' });
    await expect(makeBedCard).toBeVisible();
    await expect(waterPlantsCard).toBeVisible();

    await makeBedCard.getByRole('button', { name: /Send back/i }).click();
    const sendBackDialog = page.getByRole('dialog', { name: 'Send chore back' });
    await expect(sendBackDialog).toBeVisible();
    await sendBackDialog.getByLabel(/^Reason/i).fill('Straighten pillow');
    await sendBackDialog.getByRole('button', { name: 'Send back' }).click();
    await expect(sendBackDialog).toBeHidden();

    const approveAllBtn = page.getByRole('button', { name: 'Approve all (1 · $0.75)' });
    await expect(approveAllBtn).toBeVisible();

    const bothCommitsDone = Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes('/api/approvals') &&
          res.request().method() === 'POST' &&
          (res.request().postData() ?? '').includes('sendBackCompletion'),
        { timeout: 12_000 }
      ),
      page.waitForResponse(
        (res) =>
          res.url().includes('/api/approvals') &&
          res.request().method() === 'POST' &&
          (res.request().postData() ?? '').includes('approveAllCompletions'),
        { timeout: 12_000 }
      )
    ]);
    await approveAllBtn.click();
    const [sendBackResp, approveAllResp] = await bothCommitsDone;
    expect(sendBackResp.status()).toBe(200);
    expect(approveAllResp.status()).toBe(200);
    await expect(page.getByRole('status').filter({ hasText: /Undo/i })).toHaveCount(0);

    // Kid has $0.50 (Feed pet) + $0.75 (Water plants) = $1.25, and Make bed is sent back
    await kidDevice.page.reload();
    const celebrationDialog = kidDevice.page.getByRole('dialog', { name: 'Nice work!' });
    await expect(celebrationDialog).toBeVisible();
    await celebrationDialog.getByRole('button', { name: 'Awesome!' }).click();
    await expect(kidDevice.page.getByTestId('tile-balance')).toContainText('$1.25');
    const kidBedCard = kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Make bed' });
    await expect(kidBedCard).toHaveAttribute('data-status', 'sent_back');

    // 3. Failed deferred commit after navigation surfaces dismissible error banner in parent layout
    await kidDevice.page.getByRole('button', { name: 'Check Make bed again' }).click();
    await expect(kidBedCard).toHaveAttribute('data-status', 'pending');
    await page.reload();
    await expect(makeBedCard).toBeVisible();

    let failOnce = true;
    await page.route('**/api/approvals', async (route) => {
      if (failOnce && route.request().method() === 'POST') {
        failOnce = false;
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Simulated server outage' })
        });
        return;
      }
      await route.continue();
    });

    try {
      await makeBedCard.getByRole('button', { name: /Approve \$0\.25/i }).click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Approved Make bed ($0.25)' })
      ).toBeVisible();

      // Navigate away immediately before 5s timer -> triggers keepalive flush that fails with 500
      const parentMobileNav = page.getByRole('navigation', { name: 'Parent mobile navigation' });
      await parentMobileNav.getByRole('link', { name: 'Family' }).click();
      await page.waitForURL('**/family');

      const errorBanner = page.getByTestId('deferred-commit-error-banner');
      await expect(errorBanner).toBeVisible();
      await expect(errorBanner).toContainText('Could not save: Approved Make bed ($0.25)');
      await expect(errorBanner).toContainText('Simulated server outage');
      await expectMinTapTarget(errorBanner.getByRole('link', { name: /Review & retry/i }));
      await expectMinTapTarget(errorBanner.getByRole('button', { name: 'Dismiss' }));
      await expectNoHorizontalOverflow(page);

      await errorBanner.getByRole('button', { name: 'Dismiss' }).click();
      await expect(errorBanner).toHaveCount(0);

      await page.reload();
      await expect(page.getByTestId('deferred-commit-error-banner')).toHaveCount(0);
    } finally {
      await page.unroute('**/api/approvals');
    }
  } finally {
    await kidDevice.context.close();
  }
});
