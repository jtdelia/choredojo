import { expect, test, type Page } from '@playwright/test';
import {
  completeFirstRunSetup,
  createChoreViaSheet,
  expectMinTapTarget,
  expectNoHorizontalOverflow,
  resetTestState,
  submitPinInDialog,
  waitForUndoApprovalCommit
} from './helpers';

async function assignHabitsForKid(
  parentPage: Page,
  kidName: string,
  habitNames: readonly string[]
): Promise<void> {
  if (!parentPage.url().includes('/manage/habits')) {
    await parentPage.goto('/manage/habits');
  }
  await expect(parentPage.getByRole('heading', { level: 1, name: 'Habits' })).toBeVisible();

  const kidLink = parentPage
    .getByRole('navigation', { name: 'Select kid for habits' })
    .getByRole('link', { name: new RegExp(kidName, 'i') });
  if ((await kidLink.getAttribute('aria-current')) !== 'page') {
    await kidLink.click();
  }

  await expect(
    parentPage.getByRole('heading', { level: 3, name: `${kidName}'s daily habits` })
  ).toBeVisible();

  const picker = parentPage.getByRole('list', { name: `Habit picker for ${kidName}` });
  await expect(picker).toBeVisible();

  for (const habitName of habitNames) {
    const checkbox = picker.getByRole('checkbox', { name: new RegExp(habitName, 'i') });
    if (!(await checkbox.isChecked())) {
      await checkbox.check();
    }
  }

  await expect(parentPage.getByTestId('kid-habit-count')).toContainText(
    `${habitNames.length} / 6 selected`
  );
  await parentPage.getByRole('button', { name: 'Save habits' }).click();
  await expect(parentPage.getByRole('status')).toContainText(
    `Saved ${kidName}'s daily habits (${habitNames.length}).`
  );
}

async function setupBoardWithChoresAndHabits(page: Page): Promise<void> {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  await assignHabitsForKid(page, 'Riley', ['Make bed', 'Tidy room']);
  await assignHabitsForKid(page, 'Sam', ['Make bed']);

  await createChoreViaSheet(page, {
    name: 'Wash dishes',
    kidNames: ['Riley', 'Sam'],
    rewardPreset: '$1.00',
    mode: 'each'
  });
  await createChoreViaSheet(page, {
    name: 'Take out trash',
    kidNames: ['Riley', 'Sam'],
    rewardPreset: '$0.75',
    mode: 'race'
  });

  await page.goto('/family');
  await expect(page.getByRole('heading', { level: 1, name: 'Family settings' })).toBeVisible();
  await page.getByLabel(/Board name/i).fill('Kitchen tablet');
  await page.getByRole('button', { name: 'Mark this device as a Family board' }).click();
  await page.waitForURL('**/board');
}

test.beforeEach(async () => {
  await resetTestState();
});

test('Family board displays live read-only Kid columns, responsive phone/tablet layouts, Kid PIN -> Home, and Parent PIN -> Approvals', async ({
  page
}) => {
  await setupBoardWithChoresAndHabits(page);

  await expect(page.getByText('Family board', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'The Tanaka Family' })).toBeVisible();
  await expect(page.getByTestId('board-today-label')).toBeVisible();

  // Mobile 390x844: smooth horizontal scroll inside board-columns with zero document overflow
  await expectNoHorizontalOverflow(page);
  const mobileScrollCheck = await page.getByTestId('board-columns').evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth
  }));
  expect(mobileScrollCheck.scrollWidth).toBeGreaterThan(mobileScrollCheck.clientWidth);

  const columns = page.getByTestId('board-kid-column');
  await expect(columns).toHaveCount(2);

  const rileyCol = columns.filter({
    has: page.getByRole('heading', { level: 2, name: 'Riley', exact: true })
  });
  const samCol = columns.filter({
    has: page.getByRole('heading', { level: 2, name: 'Sam', exact: true })
  });

  await expect(rileyCol).toHaveAttribute('data-accent', 'ocean');
  await expect(samCol).toHaveAttribute('data-accent', 'forest');

  // Verify initial read-only column contents: progress ring, balance, habits, chores, belt & streak
  await expect(rileyCol.getByTestId('board-kid-progress-ring')).toHaveAttribute(
    'aria-valuetext',
    '0 of 4 done'
  );
  await expect(rileyCol.getByTestId('board-kid-balance')).toHaveText('$0.00');
  await expect(rileyCol.getByTestId('board-kid-belt')).toContainText('White belt');
  await expect(rileyCol.getByTestId('board-kid-habits')).toContainText('Make bed');
  await expect(rileyCol.getByTestId('board-kid-habits')).toContainText('Tidy room');
  await expect(rileyCol.getByTestId('board-kid-chores')).toContainText('Wash dishes');
  await expect(rileyCol.getByTestId('board-kid-chores')).toContainText('Take out trash');

  await expect(samCol.getByTestId('board-kid-progress-ring')).toHaveAttribute(
    'aria-valuetext',
    '0 of 3 done'
  );
  await expect(samCol.getByTestId('board-kid-balance')).toHaveText('$0.00');

  // Strict read-only board: each Kid column has ONLY the Open <Name> button (no anonymous check-offs)
  await expect(rileyCol.getByRole('button')).toHaveCount(1);
  await expect(rileyCol.getByRole('button', { name: 'Open Riley' })).toBeVisible();
  await expectMinTapTarget(rileyCol.getByRole('button', { name: 'Open Riley' }));
  await expect(samCol.getByRole('button')).toHaveCount(1);

  // Landscape tablet 1024x768: multi-column side-by-side grid with zero overflow
  await page.setViewportSize({ width: 1024, height: 768 });
  await expectNoHorizontalOverflow(page);
  const rileyBox = await rileyCol.boundingBox();
  const samBox = await samCol.boundingBox();
  expect(rileyBox).not.toBeNull();
  expect(samBox).not.toBeNull();
  expect(Math.abs(rileyBox!.y - samBox!.y)).toBeLessThan(8);
  expect(rileyBox!.x).toBeLessThan(samBox!.x);

  // Tapping anywhere on Riley's column (e.g. the Balance area) opens Riley's PIN sheet via the stretched button overlay
  const rileyBalanceBox = await rileyCol.getByTestId('board-kid-balance').boundingBox();
  expect(rileyBalanceBox).not.toBeNull();
  await page.mouse.click(
    rileyBalanceBox!.x + rileyBalanceBox!.width / 2,
    rileyBalanceBox!.y + rileyBalanceBox!.height / 2
  );
  await submitPinInDialog(page, '2222');
  await page.waitForURL('**/home');
  await expect(page.getByRole('heading', { level: 1, name: 'Hi, Riley!' })).toBeVisible();

  // Riley checks Wash dishes, Take out trash (race), and Make bed habit
  await page.getByRole('button', { name: 'Check Wash dishes' }).click();
  await expect(
    page
      .getByTestId('kid-chore-card')
      .filter({ hasText: 'Wash dishes' })
      .getByText('Waiting for approval')
  ).toBeVisible();

  await page.getByRole('button', { name: 'Check Take out trash' }).click();
  await expect(
    page
      .getByTestId('kid-chore-card')
      .filter({ hasText: 'Take out trash' })
      .getByText('Waiting for approval')
  ).toBeVisible();

  await page.getByRole('button', { name: 'Check Make bed' }).click();
  await expect(page.getByTestId('kid-habit-card').filter({ hasText: 'Make bed' })).toHaveAttribute(
    'data-checked',
    'true'
  );

  // Return to Family board and verify live statuses across both Kid columns
  await page.getByRole('button', { name: 'Board' }).click();
  await page.waitForURL('**/board');

  await expect(rileyCol.getByTestId('board-kid-progress-ring')).toHaveAttribute(
    'aria-valuetext',
    '3 of 4 done'
  );
  await expect(
    rileyCol.getByTestId('board-habit-item').filter({ hasText: 'Make bed' })
  ).toContainText('Done');
  await expect(
    rileyCol.getByTestId('board-chore-item').filter({ hasText: 'Wash dishes' })
  ).toHaveAttribute('data-status', 'pending');
  await expect(
    rileyCol.getByTestId('board-chore-item').filter({ hasText: 'Take out trash' })
  ).toHaveAttribute('data-status', 'pending');

  // Sam sees First-to-finish chore claimed by Riley, so Sam has 0 of 2 due
  await expect(
    samCol.getByTestId('board-chore-item').filter({ hasText: 'Take out trash' })
  ).toHaveAttribute('data-status', 'taken_by_sibling');
  await expect(
    samCol.getByTestId('board-chore-item').filter({ hasText: 'Take out trash' })
  ).toContainText("Riley's on it");
  await expect(samCol.getByTestId('board-kid-progress-ring')).toHaveAttribute(
    'aria-valuetext',
    '0 of 2 done'
  );

  // Parent unlock with Parent PIN -> opens Approvals -> approve Wash dishes ($1.00)
  await page.getByRole('button', { name: 'Parent unlock' }).click();
  await submitPinInDialog(page, '1234');
  await page.waitForURL('**/manage/approve');
  await expect(page.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible();

  const dishesCard = page
    .locator('article[data-testid^="approval-completion-"]')
    .filter({ hasText: 'Wash dishes' });
  await dishesCard.getByRole('button', { name: /Approve \$1\.00/i }).click();
  await waitForUndoApprovalCommit(page);

  // Return to Family board -> Riley's Balance is now $1.00 and Wash dishes shows Earned $1.00
  await page.getByRole('button', { name: 'Board' }).click();
  await page.waitForURL('**/board');

  await expect(rileyCol.getByTestId('board-kid-balance')).toHaveText('$1.00');
  const rileyDishesBoardItem = rileyCol
    .getByTestId('board-chore-item')
    .filter({ hasText: 'Wash dishes' });
  await expect(rileyDishesBoardItem).toHaveAttribute('data-status', 'approved');
  await expect(rileyDishesBoardItem).toContainText('Earned $1.00');
});

test('Family board automatically returns to /board after 2 minutes idle for Kids and 5 minutes idle for Parent unlock', async ({
  page
}) => {
  await setupBoardWithChoresAndHabits(page);

  // Install virtual browser clock after setup so idle timers run deterministically
  await page.clock.install();

  // 1. Unlock Kid profile (Riley) -> verify 2-minute idle return back to /board
  await page.getByRole('button', { name: 'Open Riley' }).click();
  await submitPinInDialog(page, '2222');
  await page.waitForURL('**/home');
  await expect(page.getByRole('heading', { level: 1, name: 'Hi, Riley!' })).toBeVisible();

  // At 1m50s idle, Riley is still on /home
  await page.clock.runFor(110_000);
  await expect(page).toHaveURL(/\/home$/);

  // After crossing 2 minutes idle, board automatically locks and navigates back to /board
  await page.clock.runFor(15_000);
  await page.waitForURL('**/board');
  await expect(page.getByRole('heading', { level: 1, name: 'The Tanaka Family' })).toBeVisible();

  // 2. Unlock Parent profile -> verify 5-minute idle return (NOT locked at 2 minutes)
  await page.getByRole('button', { name: 'Parent unlock' }).click();
  await submitPinInDialog(page, '1234');
  await page.waitForURL('**/manage/approve');
  await expect(page.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible();

  // After 2m30s idle (past kid timeout), Parent is STILL unlocked on /manage/approve
  await page.clock.runFor(150_000);
  await expect(page).toHaveURL(/\/manage\/approve$/);

  // After crossing 5 minutes idle total, board automatically locks and returns to /board
  await page.clock.runFor(160_000);
  await page.waitForURL('**/board');
  await expect(page.getByRole('heading', { level: 1, name: 'The Tanaka Family' })).toBeVisible();
});
