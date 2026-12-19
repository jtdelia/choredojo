import zlib from 'node:zlib';
import { expect, test } from '@playwright/test';
import {
  COLD_START_BUDGET_MS,
  KID_HOME_JS_BUDGET_BYTES,
  measureKidHomeBundle,
  measureProductionColdStart
} from '../scripts/check-perf-budget.mjs';
import {
  assertNoSeriousAxeViolations,
  createChoreViaSheet,
  DEFAULT_KIDS,
  E2E_PARENT_EMAIL,
  expectNoHorizontalOverflow,
  linkKidDevice,
  MOBILE_CONTEXT_OPTIONS,
  resetTestState,
  signInParentViaEmulator,
  waitForUndoApprovalCommit
} from './helpers';

test.setTimeout(90_000);

test.beforeEach(async () => {
  await resetTestState();
});

test('WCAG 2.2 AA accessibility audit across all 8 core screens (+ Habits) in 390×844 mobile viewport', async ({
  browser,
  page
}) => {
  // 1. Setup (/setup) — scan all 4 setup steps with axe WCAG 2.2 AA
  await signInParentViaEmulator(page, { email: E2E_PARENT_EMAIL, name: 'Alex' });
  await page.waitForURL('**/setup');
  await expect(page.getByRole('heading', { level: 1, name: 'Name your family' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await assertNoSeriousAxeViolations(page, 'Setup Step 1 (/setup)');

  await page.getByLabel('Family name').fill('The Tanaka Family');
  await page.getByLabel(/Search time zones/i).fill('America/Los_Angeles');
  await page.getByLabel('Time zone', { exact: true }).selectOption('America/Los_Angeles');
  await page.getByRole('button', { name: 'Next' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Set up your profile' })).toBeVisible();
  await assertNoSeriousAxeViolations(page, 'Setup Step 2 (/setup)');

  await page.getByLabel('Your display name').fill('Alex');
  await page
    .getByRole('radiogroup', { name: 'Your accent color' })
    .getByRole('radio', { name: 'Ember' })
    .click();
  await page
    .getByRole('radiogroup', { name: 'Your avatar' })
    .getByRole('radio', { name: 'Dojo uniform' })
    .click();
  await page.getByLabel(/^PIN \(/i).fill('1234');
  await page.getByLabel('Confirm PIN').fill('1234');
  await page.getByRole('button', { name: 'Next' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Add kids' })).toBeVisible();
  await assertNoSeriousAxeViolations(page, 'Setup Step 3 (/setup)');

  for (const kid of DEFAULT_KIDS) {
    await page.getByRole('button', { name: /\+ Add (a|another) kid/i }).click();
    await page.getByLabel('Kid name').fill(kid.name);
    if (kid.age !== undefined) {
      await page.getByLabel(/Age/i).fill(kid.age);
    }
    await page
      .getByRole('radiogroup', { name: 'Kid accent color' })
      .getByRole('radio', { name: kid.colorLabel })
      .click();
    await page
      .getByRole('radiogroup', { name: 'Kid avatar' })
      .getByRole('radio', { name: kid.avatarLabel })
      .click();
    await page.getByLabel(/^Kid PIN/i).fill(kid.pin);
    await page.getByRole('button', { name: 'Save kid' }).click();
    await expect(page.getByRole('list', { name: 'Kids to add' }).getByText(kid.name)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Next' }).click();

  await expect(
    page.getByRole('heading', { level: 1, name: 'Starter chores & habits' })
  ).toBeVisible();
  await assertNoSeriousAxeViolations(page, 'Setup Step 4 (/setup)');

  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.waitForURL('**/manage/approve');
  await expect(page.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible();

  // 2. Chores (/manage/chores) — create chores and audit
  await createChoreViaSheet(page, {
    name: 'Wash dishes',
    kidNames: ['Riley', 'Sam'],
    rewardCustom: '5.00',
    mode: 'each'
  });
  await createChoreViaSheet(page, {
    name: 'Take out trash',
    kidNames: ['Riley', 'Sam'],
    rewardPreset: '$0.75',
    mode: 'race'
  });
  await expectNoHorizontalOverflow(page);
  await assertNoSeriousAxeViolations(page, 'Chores (/manage/chores)');

  // Bonus: Habits (/manage/habits) — assign habits to Riley and audit
  await page.goto('/manage/habits');
  await expect(page.getByRole('heading', { level: 1, name: 'Habits' })).toBeVisible();
  const picker = page.getByRole('list', { name: 'Habit picker for Riley' });
  await picker.getByRole('checkbox', { name: /Make bed/i }).check();
  await picker.getByRole('checkbox', { name: /Tidy room/i }).check();
  await page.getByRole('button', { name: 'Save habits' }).click();
  await expect(page.getByRole('status')).toContainText("Saved Riley's daily habits (2).");
  await expectNoHorizontalOverflow(page);
  await assertNoSeriousAxeViolations(page, 'Habits (/manage/habits)');

  // 3. Family settings (/family) — audit with members, belt ladder, and link code
  await page.goto('/family');
  await expect(page.getByRole('heading', { level: 1, name: 'Family settings' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await assertNoSeriousAxeViolations(page, 'Family settings (/family)');

  // Link Riley's kid device and generate rich kid activity for Home, Wallet, Progress, and Approvals
  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });
  try {
    // Check one chore so parent can approve it and fund Riley's wallet
    await kidDevice.page.getByRole('button', { name: 'Check Wash dishes' }).click();
    await expect(
      kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Wash dishes' })
    ).toHaveAttribute('data-status', 'pending');

    await page.goto('/manage/approve');
    const dishesCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Wash dishes' });
    const approveCommit = waitForUndoApprovalCommit(page);
    await dishesCard.getByRole('button', { name: /Approve \$5\.00/i }).click();
    await approveCommit;

    // Reload Kid Home, audit and dismiss the approval Celebration sheet, then check chores and habits
    await kidDevice.page.reload();
    const celebrationDialog = kidDevice.page.getByRole('dialog');
    await expect(celebrationDialog).toBeVisible();
    await assertNoSeriousAxeViolations(kidDevice.page, 'Celebration sheet (/home)');
    await celebrationDialog
      .getByRole('button', { name: /Awesome|Nice|Close/i })
      .first()
      .click();
    await expect(celebrationDialog).toBeHidden();

    await kidDevice.page.getByRole('button', { name: 'Check Take out trash' }).click();
    await expect(
      kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Take out trash' })
    ).toHaveAttribute('data-status', 'pending');

    await kidDevice.page.getByRole('button', { name: 'Check Make bed' }).click();
    await expect(
      kidDevice.page.getByTestId('kid-habit-card').filter({ hasText: 'Make bed' })
    ).toHaveAttribute('data-checked', 'true');

    // 4. Kid Home (/home) — audit light mode, dark mode, and Request sheet
    await expectNoHorizontalOverflow(kidDevice.page);
    await assertNoSeriousAxeViolations(kidDevice.page, 'Kid Home (/home) light');

    await kidDevice.page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await kidDevice.page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((anim) => anim instanceof CSSTransition)
          .map((anim) => anim.finished.catch(() => undefined))
      )
    );
    await assertNoSeriousAxeViolations(kidDevice.page, 'Kid Home (/home) dark');
    await kidDevice.page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
    await kidDevice.page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((anim) => anim instanceof CSSTransition)
          .map((anim) => anim.finished.catch(() => undefined))
      )
    );

    // Open Request sheet to verify focus-trapped dialog and radio group a11y, then submit a request
    await kidDevice.page.getByRole('button', { name: /^Request$/i }).click();
    const requestDialog = kidDevice.page.getByRole('dialog', { name: 'Request a chore' });
    await expect(requestDialog).toBeVisible();
    await assertNoSeriousAxeViolations(kidDevice.page, 'Kid Home Request sheet (/home)');
    await requestDialog.getByLabel('Chore name').fill('Sweep patio');
    await requestDialog.getByRole('button', { name: 'Send request' }).click();
    await expect(requestDialog).toBeHidden();

    // 5. Wallet (/wallet) — create a Goal, add money, request Cash-out, and audit
    await kidDevice.page.goto('/wallet');
    await expect(kidDevice.page.getByRole('heading', { level: 1, name: 'Wallet' })).toBeVisible();

    await kidDevice.page.getByRole('button', { name: 'New goal' }).click();
    const newGoalDialog = kidDevice.page.getByRole('dialog', { name: 'New goal' });
    await expect(newGoalDialog).toBeVisible();
    await newGoalDialog.getByLabel('Goal name').fill('Skateboard');
    await newGoalDialog.getByLabel('Target amount').fill('10.00');
    await newGoalDialog.getByRole('button', { name: 'Create goal' }).click();
    await expect(newGoalDialog).toBeHidden();

    await kidDevice.page
      .getByRole('button', { name: /Add money/i })
      .first()
      .click();
    const addMoneyDialog = kidDevice.page.getByRole('dialog', { name: /Add money/i });
    await expect(addMoneyDialog).toBeVisible();
    await addMoneyDialog.getByLabel(/Amount/i).fill('2.00');
    await addMoneyDialog.getByRole('button', { name: /Add \$2\.00|Save|Deposit/i }).click();
    await expect(addMoneyDialog).toBeHidden();

    await kidDevice.page.getByTestId('wallet-cashout-button').click();
    const cashoutDialog = kidDevice.page.getByRole('dialog', { name: 'Cash out' });
    await expect(cashoutDialog).toBeVisible();
    await cashoutDialog.getByLabel('Amount to cash out').fill('2.00');
    await assertNoSeriousAxeViolations(kidDevice.page, 'Wallet Cash-out sheet (/wallet)');
    await cashoutDialog.getByTestId('cashout-submit-button').click();
    await expect(cashoutDialog).toBeHidden();

    await expectNoHorizontalOverflow(kidDevice.page);
    await assertNoSeriousAxeViolations(kidDevice.page, 'Wallet (/wallet)');

    // 6. Progress (/progress) — audit 7-day chart, belt ladder, and badges
    await kidDevice.page.goto('/progress');
    await expect(kidDevice.page.getByRole('heading', { level: 1, name: 'Progress' })).toBeVisible();
    await expectNoHorizontalOverflow(kidDevice.page);
    await assertNoSeriousAxeViolations(kidDevice.page, 'Progress (/progress)');
  } finally {
    await kidDevice.context.close();
  }

  // 7. Approvals (/manage/approve) — audit with pending completion, request, AND cash-out
  await page.goto('/manage/approve');
  await expect(page.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible();
  await expect(page.getByTestId('approvals-cashouts-section')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await assertNoSeriousAxeViolations(page, 'Approvals (/manage/approve)');

  // 8. Family board (/board) — mark board and audit in mobile viewport
  await page.goto('/family');
  await page.getByLabel(/Board name/i).fill('Kitchen tablet');
  await page.getByRole('button', { name: 'Mark this device as a Family board' }).click();
  await page.waitForURL('**/board');
  await expect(page.getByRole('heading', { level: 1, name: 'The Tanaka Family' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await assertNoSeriousAxeViolations(page, 'Family board (/board)');
});

test('Performance budget: Kid Home client JavaScript stays under 100 KB and production cold start to /healthz stays under 2 seconds', async ({
  browser,
  page
}) => {
  // 1. Static build manifest budget check for /(kid)/home
  const manifestReport = measureKidHomeBundle();
  expect(
    manifestReport.totalGzipBytes,
    `Kid Home built JS bundle (${manifestReport.totalGzipBytes} B gzip) must stay strictly under 100 KB (${KID_HOME_JS_BUDGET_BYTES} B)`
  ).toBeLessThan(KID_HOME_JS_BUDGET_BYTES);

  // 2. Runtime Playwright network JS transfer budget check on /home
  await signInParentViaEmulator(page, { email: E2E_PARENT_EMAIL, name: 'Alex' });
  await page.waitForURL('**/setup');
  await page.getByLabel('Family name').fill('Perf Test Family');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel('Your display name').fill('Alex');
  await page.getByLabel(/^PIN \(/i).fill('1234');
  await page.getByLabel('Confirm PIN').fill('1234');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: /\+ Add (a|another) kid/i }).click();
  await page.getByLabel('Kid name').fill('Riley');
  await page.getByLabel(/^Kid PIN/i).fill('2222');
  await page.getByRole('button', { name: 'Save kid' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.waitForURL('**/manage/approve');

  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });
  try {
    // Open a clean context sharing the kid session cookie so no cached chunks are skipped
    const cookies = await kidDevice.context.cookies();
    const freshContext = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
    await freshContext.addCookies(cookies);
    const freshPage = await freshContext.newPage();

    const loadedJsAssets = new Map<string, { rawBytes: number; gzipBytes: number }>();
    freshPage.on('response', async (response) => {
      const url = response.url();
      if (!url.includes('/_app/immutable/') || !url.endsWith('.js')) {
        return;
      }
      if (loadedJsAssets.has(url)) {
        return;
      }
      try {
        const body = await response.body();
        const gzipped = zlib.gzipSync(body, { level: 9 });
        loadedJsAssets.set(url, { rawBytes: body.length, gzipBytes: gzipped.length });
      } catch {
        // Ignore responses aborted on teardown
      }
    });

    try {
      await freshPage.goto('/home', { waitUntil: 'networkidle' });
      await expect(freshPage.getByRole('heading', { level: 1, name: 'Hi, Riley!' })).toBeVisible();

      let totalRuntimeGzipBytes = 0;
      let totalRuntimeRawBytes = 0;
      for (const stats of loadedJsAssets.values()) {
        totalRuntimeGzipBytes += stats.gzipBytes;
        totalRuntimeRawBytes += stats.rawBytes;
      }

      expect(loadedJsAssets.size).toBeGreaterThan(0);
      expect(
        totalRuntimeGzipBytes,
        `Kid Home runtime JS loaded on /home (${totalRuntimeGzipBytes} B gzip / ${totalRuntimeRawBytes} B raw across ${loadedJsAssets.size} files) must stay strictly under 100 KB (${KID_HOME_JS_BUDGET_BYTES} B)`
      ).toBeLessThan(KID_HOME_JS_BUDGET_BYTES);
    } finally {
      await freshContext.close();
    }
  } finally {
    await kidDevice.context.close();
  }

  // 3. Production Node server cold start (`node build/index.js`) to GET /healthz HTTP 200 < 2 seconds
  const coldStart = await measureProductionColdStart();
  expect(coldStart.status).toBe(200);
  expect(coldStart.body).toBe('{"ok":true}');
  expect(
    coldStart.elapsedMs,
    `Production server cold start to GET /healthz (${coldStart.elapsedMs} ms) must stay strictly under ${COLD_START_BUDGET_MS} ms`
  ).toBeLessThan(COLD_START_BUDGET_MS);
});
