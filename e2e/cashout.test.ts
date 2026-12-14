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

test('Phase 3 Cash-out journey at 390×844: Kid earns $5.00, previews 20% Vault split, requests Cash-out, Parent approves in Approvals, Kid sees updated Available, Vault, Balance, and Ledger', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  // 1. Parent creates a $5.00 Chore for Riley
  await createChoreViaSheet(page, {
    name: 'Wash the car',
    kidNames: ['Riley'],
    rewardCustom: '5.00'
  });

  // 2. Link Riley's mobile Kid device (390×844) and earn $5.00 via Chore completion + approval
  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });

  try {
    await kidDevice.page.getByRole('button', { name: 'Check Wash the car' }).click();
    await expect(
      kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Wash the car' })
    ).toHaveAttribute('data-status', 'pending');

    await page.goto('/manage/approve');
    const completionCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Wash the car' });
    await expect(completionCard).toBeVisible();

    const choreCommit = waitForUndoApprovalCommit(page);
    await completionCard.getByRole('button', { name: /Approve \$5\.00/i }).click();
    await choreCommit;
    await expect(page.getByText('All caught up')).toBeVisible();

    // 3. Kid opens /wallet via bottom nav and verifies initial $5.00 Balance / Available / $0.00 Vault
    const kidNav = kidDevice.page.getByRole('navigation', { name: 'Kid navigation' });
    await kidNav.getByRole('link', { name: 'Wallet' }).click();
    await kidDevice.page.waitForURL('**/wallet');
    await expect(kidDevice.page.getByRole('heading', { level: 1, name: 'Wallet' })).toBeVisible();
    await expectNoHorizontalOverflow(kidDevice.page);

    const balanceCard = kidDevice.page.getByTestId('wallet-balance-card');
    const availableBox = kidDevice.page.getByTestId('wallet-available');
    const vaultBox = kidDevice.page.getByTestId('wallet-vault');

    await expect(balanceCard).toContainText('$5.00');
    await expect(availableBox).toContainText('$5.00');
    await expect(vaultBox).toContainText('$0.00');
    await expect(vaultBox).toContainText('20% share on cash-outs');

    // 4. Kid taps Cash out, enters $5.00, inspects live Vault split preview ($4.00 cash / $1.00 Vault), and submits
    const cashoutButton = kidDevice.page.getByTestId('wallet-cashout-button');
    await expectMinTapTarget(cashoutButton);
    await cashoutButton.click();

    const cashoutDialog = kidDevice.page.getByRole('dialog', { name: 'Cash out' });
    await expect(cashoutDialog).toBeVisible();
    await expectNoHorizontalOverflow(kidDevice.page);
    await expect(cashoutDialog.getByTestId('cashout-sheet-available')).toHaveText('$5.00');

    const amountInput = cashoutDialog.getByLabel('Amount to cash out');
    await amountInput.fill('5.00');

    await expect(cashoutDialog.getByTestId('cashout-preview-kid-cash')).toHaveText('$4.00');
    await expect(cashoutDialog.getByTestId('cashout-preview-vault-share')).toHaveText('$1.00');
    await expect(cashoutDialog.getByTestId('cashout-split-preview')).toContainText(
      'To your Vault (20%)'
    );

    const submitCashoutButton = cashoutDialog.getByTestId('cashout-submit-button');
    await expectMinTapTarget(submitCashoutButton);
    await expect(submitCashoutButton).toContainText('Request $5.00 cash-out');
    await submitCashoutButton.click();
    await expect(cashoutDialog).toBeHidden();

    // Available drops immediately to $0.00 while Balance stays $5.00 and pending Cash-out is shown
    await expect(balanceCard).toContainText('$5.00');
    await expect(availableBox).toContainText('$0.00');
    await expect(availableBox).toContainText('$5.00 spendable − $5.00 pending cash-out');
    await expect(vaultBox).toContainText('$0.00');

    const pendingSection = kidDevice.page.getByTestId('wallet-pending-cashouts');
    await expect(pendingSection).toBeVisible();
    await expect(pendingSection).toContainText('$5.00 held');
    const pendingItem = pendingSection.getByTestId('wallet-pending-cashout-item');
    await expect(pendingItem).toHaveCount(1);
    await expect(pendingItem).toContainText('$4.00 cash · $1.00 Vault');
    await expect(pendingItem).toContainText('$5.00');
    await expectNoHorizontalOverflow(kidDevice.page);

    // 5. Parent opens /manage/approve, sees badge count 1 and Cash-out card with $4.00 cash / $1.00 Vault split, and approves it
    await page.reload();
    const approveBadge = page.getByTestId('approvals-mobile-nav-badge');
    await expect(approveBadge).toBeVisible();
    await expect(approveBadge).toContainText('1');
    await expectNoHorizontalOverflow(page);

    const cashoutsSection = page.getByTestId('approvals-cashouts-section');
    await expect(cashoutsSection).toBeVisible();
    await expect(cashoutsSection.getByRole('heading', { name: 'Cash-outs (1)' })).toBeVisible();

    const cashoutCard = cashoutsSection.locator('article[data-testid^="approval-cashout-"]');
    await expect(cashoutCard).toHaveCount(1);
    await expect(cashoutCard).toContainText('Riley');
    await expect(cashoutCard).toContainText('$5.00');
    await expect(cashoutCard.getByTestId('cashout-approval-kid-cash')).toHaveText('$4.00');
    await expect(cashoutCard.getByTestId('cashout-approval-vault-share')).toHaveText('$1.00');

    await expectMinTapTarget(cashoutCard.getByRole('button', { name: /^Approve /i }));
    await expectMinTapTarget(cashoutCard.getByRole('button', { name: /^Deny /i }));

    const cashoutCommit = waitForUndoApprovalCommit(page);
    await swipeRowHorizontal(page, cashoutCard, 'right');

    const undoToast = page
      .getByRole('status')
      .filter({ hasText: "Approved Riley's $5.00 cash-out ($4.00 cash · $1.00 Vault)" });
    await expect(undoToast).toBeVisible();
    await expectMinTapTarget(undoToast.getByRole('button', { name: 'Undo' }));
    await expect(page.getByText('All caught up')).toBeVisible();

    await cashoutCommit;
    await expect(page.getByTestId('approvals-mobile-nav-badge')).toHaveCount(0);
    await expect(page.getByText('All caught up')).toBeVisible();

    // 6. Kid returns to /wallet and sees Available ($0.00), Vault ($1.00), Balance ($1.00), and chronological Ledger entries
    await kidDevice.page.reload();
    await expect(kidDevice.page.getByRole('heading', { level: 1, name: 'Wallet' })).toBeVisible();
    await expectNoHorizontalOverflow(kidDevice.page);

    await expect(balanceCard).toContainText('$1.00');
    await expect(availableBox).toContainText('$0.00');
    await expect(vaultBox).toContainText('$1.00');
    await expect(kidDevice.page.getByTestId('wallet-pending-cashouts')).toHaveCount(0);

    const ledgerEntries = kidDevice.page.getByTestId('wallet-ledger-entry');
    await expect(ledgerEntries).toHaveCount(3);

    // Newest-first chronological entries: Cash-out (-$5.00 Spendable), Vault share (+$1.00 Vault), Chore reward (+$5.00 Spendable)
    await expect(ledgerEntries.nth(0)).toContainText('Cash-out ($4.00 cash, $1.00 Vault)');
    await expect(ledgerEntries.nth(0).getByTestId('ledger-entry-place')).toHaveText('Spendable');
    await expect(ledgerEntries.nth(0).getByTestId('ledger-entry-amount')).toHaveText('-$5.00');

    await expect(ledgerEntries.nth(1)).toContainText('Vault share from cash-out');
    await expect(ledgerEntries.nth(1).getByTestId('ledger-entry-place')).toHaveText('Vault');
    await expect(ledgerEntries.nth(1).getByTestId('ledger-entry-amount')).toHaveText('+$1.00');

    await expect(ledgerEntries.nth(2)).toContainText('Wash the car');
    await expect(ledgerEntries.nth(2).getByTestId('ledger-entry-place')).toHaveText('Spendable');
    await expect(ledgerEntries.nth(2).getByTestId('ledger-entry-amount')).toHaveText('+$5.00');
  } finally {
    await kidDevice.context.close();
  }
});

test('Cash-out denial in Approvals restores Kid Available balance without modifying Vault or Ledger', async ({
  browser,
  page
}) => {
  await completeFirstRunSetup(page, { selectAllStarterChores: false });

  await createChoreViaSheet(page, {
    name: 'Mow lawn',
    kidNames: ['Riley'],
    rewardCustom: '4.00'
  });

  const kidDevice = await linkKidDevice(browser, page, { lockedKidName: 'Riley' });

  try {
    await kidDevice.page.getByRole('button', { name: 'Check Mow lawn' }).click();
    await expect(
      kidDevice.page.getByTestId('kid-chore-card').filter({ hasText: 'Mow lawn' })
    ).toHaveAttribute('data-status', 'pending');

    await page.goto('/manage/approve');
    const completionCard = page
      .locator('article[data-testid^="approval-completion-"]')
      .filter({ hasText: 'Mow lawn' });
    await expect(completionCard).toBeVisible();

    const choreCommit = waitForUndoApprovalCommit(page);
    await completionCard.getByRole('button', { name: /Approve \$4\.00/i }).click();
    await choreCommit;

    // Kid requests a $3.00 Cash-out -> Available drops to $1.00
    await kidDevice.page.goto('/wallet');
    await kidDevice.page.getByTestId('wallet-cashout-button').click();
    const cashoutDialog = kidDevice.page.getByRole('dialog', { name: 'Cash out' });
    await cashoutDialog.getByLabel('Amount to cash out').fill('3.00');
    await expect(cashoutDialog.getByTestId('cashout-preview-kid-cash')).toHaveText('$2.40');
    await expect(cashoutDialog.getByTestId('cashout-preview-vault-share')).toHaveText('$0.60');
    await cashoutDialog.getByTestId('cashout-submit-button').click();
    await expect(cashoutDialog).toBeHidden();

    await expect(kidDevice.page.getByTestId('wallet-available')).toContainText('$1.00');
    await expect(kidDevice.page.getByTestId('wallet-pending-cashouts')).toBeVisible();

    // Parent denies the Cash-out in Approvals
    await page.reload();
    const cashoutCard = page.locator('article[data-testid^="approval-cashout-"]');
    await expect(cashoutCard).toBeVisible();

    const denyCommit = waitForUndoApprovalCommit(page);
    await cashoutCard.getByRole('button', { name: /^Deny /i }).click();
    await expect(
      page.getByRole('status').filter({ hasText: "Denied Riley's $3.00 cash-out" })
    ).toBeVisible();
    await denyCommit;
    await expect(page.getByText('All caught up')).toBeVisible();

    // Kid's Available returns to $4.00, Vault stays $0.00, and only the original chore entry is in Ledger
    await kidDevice.page.reload();
    await expect(kidDevice.page.getByTestId('wallet-balance-card')).toContainText('$4.00');
    await expect(kidDevice.page.getByTestId('wallet-available')).toContainText('$4.00');
    await expect(kidDevice.page.getByTestId('wallet-vault')).toContainText('$0.00');
    await expect(kidDevice.page.getByTestId('wallet-pending-cashouts')).toHaveCount(0);
    await expect(kidDevice.page.getByTestId('wallet-ledger-entry')).toHaveCount(1);
  } finally {
    await kidDevice.context.close();
  }
});
