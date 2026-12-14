import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page
} from '@playwright/test';
import { clearEmulators } from '../src/lib/server/testing/emulators';

export const E2E_PARENT_EMAIL = 'parent@example.com';
export const E2E_COPARENT_EMAIL = 'coparent@example.com';
export const E2E_UNALLOWED_EMAIL = 'stranger@example.com';

export const MOBILE_CONTEXT_OPTIONS: BrowserContextOptions = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true
};

export interface SetupKidFixture {
  name: string;
  age?: string;
  colorLabel: string;
  avatarLabel: string;
  pin: string;
}

export interface CompleteSetupOptions {
  parentEmail?: string;
  familyName?: string;
  timezone?: string;
  parentName?: string;
  parentColorLabel?: string;
  parentAvatarLabel?: string;
  parentPin?: string;
  kids?: SetupKidFixture[];
  selectAllStarterChores?: boolean;
}

export const DEFAULT_KIDS: readonly SetupKidFixture[] = [
  {
    name: 'Riley',
    age: '9',
    colorLabel: 'Ocean',
    avatarLabel: 'Fox',
    pin: '2222'
  },
  {
    name: 'Sam',
    age: '6',
    colorLabel: 'Forest',
    avatarLabel: 'Rocket',
    pin: '3333'
  }
];

export async function resetTestState(): Promise<void> {
  await clearEmulators();
}

export async function signInParentViaEmulator(
  page: Page,
  options: { email?: string; name?: string } = {}
): Promise<void> {
  const email = options.email ?? E2E_PARENT_EMAIL;

  if (!page.url().endsWith('/login')) {
    await page.goto('/login');
  }
  await expect(page.getByRole('heading', { level: 1, name: 'ChoreDojo' })).toBeVisible();

  const form = page.getByRole('form', { name: 'Local emulator sign-in' });
  await expect(form).toBeVisible();

  await form.getByLabel('Parent Google email').fill(email);
  if (options.name) {
    await form.getByLabel(/Display name/i).fill(options.name);
  }
  await form.getByRole('button', { name: 'Sign in via emulator' }).click();
}

export async function completeFirstRunSetup(
  page: Page,
  options: CompleteSetupOptions = {}
): Promise<void> {
  const familyName = options.familyName ?? 'The Tanaka Family';
  const timezone = options.timezone ?? 'America/Los_Angeles';
  const parentName = options.parentName ?? 'Alex';
  const parentColorLabel = options.parentColorLabel ?? 'Ember';
  const parentAvatarLabel = options.parentAvatarLabel ?? 'Dojo uniform';
  const parentPin = options.parentPin ?? '1234';
  const kids = options.kids ?? [...DEFAULT_KIDS];
  const selectAllStarterChores = options.selectAllStarterChores ?? true;

  await signInParentViaEmulator(page, {
    email: options.parentEmail ?? E2E_PARENT_EMAIL,
    name: parentName
  });

  await page.waitForURL('**/setup');
  await expect(page.getByRole('heading', { level: 1, name: 'Name your family' })).toBeVisible();

  // Step 1: Family name and time zone
  await expectNoHorizontalOverflow(page);
  await page.getByLabel('Family name').fill(familyName);
  await page.getByLabel(/Search time zones/i).fill(timezone);
  await page.getByLabel('Time zone', { exact: true }).selectOption(timezone);
  await expectMinTapTarget(page.getByRole('button', { name: 'Next' }));
  await page.getByRole('button', { name: 'Next' }).click();

  // Step 2: Parent profile
  await expect(page.getByRole('heading', { level: 1, name: 'Set up your profile' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByLabel('Your display name').fill(parentName);
  await page
    .getByRole('radiogroup', { name: 'Your accent color' })
    .getByRole('radio', { name: parentColorLabel })
    .click();
  await page
    .getByRole('radiogroup', { name: 'Your avatar' })
    .getByRole('radio', { name: parentAvatarLabel })
    .click();
  await page.getByLabel(/^PIN \(/i).fill(parentPin);
  await page.getByLabel('Confirm PIN').fill(parentPin);
  await page.getByRole('button', { name: 'Next' }).click();

  // Step 3: Kids
  await expect(page.getByRole('heading', { level: 1, name: 'Add kids' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  for (const kid of kids) {
    await page.getByRole('button', { name: /\+ Add (a|another) kid/i }).click();
    await expectNoHorizontalOverflow(page);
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

  await page
    .getByRole('button', { name: kids.length === 0 ? 'Continue without kids' : 'Next' })
    .click();

  // Step 4: Starter chores & habits
  await expect(
    page.getByRole('heading', { level: 1, name: 'Starter chores & habits' })
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);

  if (selectAllStarterChores) {
    const choresFieldset = page.locator('fieldset', { hasText: 'Starter chores' });
    await choresFieldset.getByRole('button', { name: 'Select all' }).click();
  }

  await expectMinTapTarget(page.getByRole('button', { name: 'Finish setup' }));
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.waitForURL('**/manage/approve');
  await expect(page.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible();
}

export async function createKidLinkCode(
  page: Page,
  options: { lockedKidName?: string } = {}
): Promise<string> {
  if (!page.url().endsWith('/family')) {
    await page.goto('/family');
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Family settings' })).toBeVisible();

  const select = page.getByLabel('Lock to one kid');
  if (options.lockedKidName) {
    await select.selectOption({ label: `${options.lockedKidName} only` });
  } else {
    await select.selectOption('');
  }

  const codeLocator = page.getByTestId('generated-link-code');
  const previousCode =
    (await codeLocator.count()) > 0 ? ((await codeLocator.textContent())?.trim() ?? null) : null;
  await page.getByRole('button', { name: 'Create link code' }).click();

  await expect(codeLocator).toBeVisible();
  await expect.poll(async () => (await codeLocator.textContent())?.trim() ?? '').toMatch(/^\d{6}$/);

  if (previousCode) {
    await expect
      .poll(async () => (await codeLocator.textContent())?.trim() ?? '')
      .not.toBe(previousCode);
  }

  const code = ((await codeLocator.textContent()) ?? '').trim();
  expect(code).toMatch(/^\d{6}$/);
  return code;
}

export async function submitPinInDialog(page: Page, pin: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: /^Enter PIN for /i });
  await expect(dialog).toBeVisible();
  const input = dialog.getByLabel('PIN', { exact: true });
  await input.fill(pin);
  await dialog.getByRole('button', { name: 'Unlock' }).click();
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth
  }));
  expect(
    overflow.scrollWidth,
    `Horizontal overflow detected (${overflow.scrollWidth}px > ${overflow.innerWidth}px) at ${page.url()}`
  ).toBeLessThanOrEqual(overflow.innerWidth);
}

export async function expectMinTapTarget(locator: Locator, minPx = 44): Promise<void> {
  await expect(locator).toBeVisible();
  await expect
    .poll(
      async () => {
        const box = await locator.boundingBox();
        return box ? Math.min(box.width, box.height) : 0;
      },
      { message: `Expected visible tap target >= ${minPx}px`, timeout: 2_000 }
    )
    .toBeGreaterThanOrEqual(minPx);
}

export function parseRgb(color: string): [number, number, number] {
  const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) {
    throw new Error(`Expected rgb() color, received: ${color}`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function relativeBrightness([r, g, b]: [number, number, number]): number {
  return (r * 299 + g * 587 + b * 114) / 1000;
}

export async function assertNoFirebaseClientCredentialsPersisted(page: Page): Promise<void> {
  const persisted = await page.evaluate(async () => {
    const localAuthKeys = Object.keys(window.localStorage).filter((key) =>
      key.toLowerCase().includes('firebase')
    );
    const sessionAuthKeys = Object.keys(window.sessionStorage).filter((key) =>
      key.toLowerCase().includes('firebase')
    );

    const authDbEntries: unknown[] = [];
    const credentialMatches: string[] = [];

    if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
      const dbs = await indexedDB.databases();
      for (const dbInfo of dbs) {
        if (!dbInfo.name || !dbInfo.name.toLowerCase().includes('firebase')) {
          continue;
        }
        const entries = await new Promise<Array<{ store: string; value: unknown }>>((resolve) => {
          const req = indexedDB.open(dbInfo.name!);
          req.onerror = () => resolve([]);
          req.onsuccess = () => {
            const db = req.result;
            const storeNames = Array.from(db.objectStoreNames);
            if (storeNames.length === 0) {
              db.close();
              resolve([]);
              return;
            }
            const tx = db.transaction(storeNames, 'readonly');
            const collected: Array<{ store: string; value: unknown }> = [];
            let pending = storeNames.length;
            for (const storeName of storeNames) {
              const allReq = tx.objectStore(storeName).getAll();
              allReq.onsuccess = () => {
                for (const value of allReq.result) {
                  collected.push({ store: storeName, value });
                }
                pending -= 1;
                if (pending === 0) {
                  db.close();
                  resolve(collected);
                }
              };
              allReq.onerror = () => {
                pending -= 1;
                if (pending === 0) {
                  db.close();
                  resolve(collected);
                }
              };
            }
          };
        });

        for (const entry of entries) {
          if (dbInfo.name === 'firebaseLocalStorageDb') {
            authDbEntries.push(entry);
          }
          const serialized = JSON.stringify(entry.value ?? '');
          if (
            /stsTokenManager|refreshToken|accessToken|authUser|parent@example\.com|coparent@example\.com/i.test(
              serialized
            )
          ) {
            credentialMatches.push(`${dbInfo.name}/${entry.store}`);
          }
        }
      }
    }

    return { localAuthKeys, sessionAuthKeys, authDbEntries, credentialMatches };
  });

  expect(persisted.localAuthKeys).toEqual([]);
  expect(persisted.sessionAuthKeys).toEqual([]);
  expect(persisted.authDbEntries).toEqual([]);
  expect(persisted.credentialMatches).toEqual([]);
}

export interface LinkedKidDevice {
  context: BrowserContext;
  page: Page;
}

export async function linkKidDevice(
  browser: Browser,
  parentPage: Page,
  options: {
    lockedKidName?: string;
    unlockKid?: { name: string; pin: string };
  } = {}
): Promise<LinkedKidDevice> {
  const code = await createKidLinkCode(parentPage, {
    lockedKidName: options.lockedKidName
  });

  const context = await browser.newContext(MOBILE_CONTEXT_OPTIONS);
  const page = await context.newPage();

  try {
    await page.goto('/join');
    await page.getByLabel('6-digit link code').fill(code);
    await page.getByRole('button', { name: 'Link device' }).click();
    await page.waitForURL('**/home');

    if (options.lockedKidName) {
      await expect(
        page.getByRole('heading', { level: 1, name: `Hi, ${options.lockedKidName}!` })
      ).toBeVisible();
    } else if (options.unlockKid) {
      await expect(
        page.getByRole('heading', { level: 1, name: 'Who is using ChoreDojo?' })
      ).toBeVisible();
      await page.getByRole('button', { name: new RegExp(options.unlockKid.name, 'i') }).click();
      await submitPinInDialog(page, options.unlockKid.pin);
      await expect(
        page.getByRole('heading', { level: 1, name: `Hi, ${options.unlockKid.name}!` })
      ).toBeVisible();
    }

    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function swipeRowHorizontal(
  page: Page,
  cardLocator: Locator,
  direction: 'right' | 'left',
  options: { distancePx?: number; startOffsetY?: number; steps?: number } = {}
): Promise<void> {
  const surface = cardLocator.locator('[data-swipe-surface]').first();
  await expect(surface).toBeVisible();
  await surface.scrollIntoViewIfNeeded();
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((anim) => {
          const effect = anim.effect as KeyframeEffect | null;
          return Boolean(effect?.pseudoElement?.startsWith('::view-transition'));
        })
        .map((anim) => anim.finished.catch(() => undefined))
    )
  );

  const box = await surface.boundingBox();
  expect(box, 'Expected visible bounding box for swipe surface').not.toBeNull();

  const distance = options.distancePx ?? 168;
  const steps = options.steps ?? 12;
  const startY = box!.y + Math.min(options.startOffsetY ?? 28, box!.height / 2);

  let startX: number;
  let endX: number;
  switch (direction) {
    case 'right':
      startX = box!.x + 28;
      endX = Math.min(box!.x + box!.width - 12, startX + distance);
      break;
    case 'left':
      startX = box!.x + box!.width - 28;
      endX = Math.max(box!.x + 12, startX - distance);
      break;
    default: {
      const exhaustiveCheck: never = direction;
      throw new Error(`Unexpected swipe direction: ${String(exhaustiveCheck)}`);
    }
  }

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, startY, { steps });
  await page.mouse.up();
}

export interface CreateChoreViaSheetOptions {
  name: string;
  kidNames: readonly string[];
  rewardPreset?: '$0.25' | '$0.50' | '$0.75' | '$1.00';
  rewardCustom?: string;
  mode?: 'each' | 'race';
}

export async function createChoreViaSheet(
  parentPage: Page,
  options: CreateChoreViaSheetOptions
): Promise<void> {
  if (!parentPage.url().includes('/manage/chores')) {
    await parentPage.goto('/manage/chores');
  }
  await expect(parentPage.getByRole('heading', { level: 1, name: 'Chores' })).toBeVisible();

  await parentPage.getByRole('button', { name: '+ Add chore' }).click();
  const dialog = parentPage.getByRole('dialog', { name: 'Add chore' });
  await expect(dialog).toBeVisible();

  for (const kidName of options.kidNames) {
    const checkbox = dialog.getByRole('checkbox', { name: new RegExp(kidName, 'i') });
    if (!(await checkbox.isChecked())) {
      await checkbox.check();
    }
  }

  if (options.mode === 'race') {
    await dialog.getByRole('radio', { name: /First to finish/i }).check();
  } else if (options.mode === 'each' && options.kidNames.length >= 2) {
    await dialog.getByRole('radio', { name: /Each does their own/i }).check();
  }

  await dialog.getByLabel(/^Name/i).fill(options.name);

  if (options.rewardPreset) {
    await dialog
      .getByRole('group', { name: 'Reward presets' })
      .getByRole('button', { name: options.rewardPreset, exact: true })
      .click();
  } else if (options.rewardCustom) {
    await dialog.getByLabel('Reward', { exact: true }).fill(options.rewardCustom);
  }

  await dialog.getByRole('button', { name: 'Add chore' }).click();
  await expect(dialog).toBeHidden();
}

export async function waitForUndoApprovalCommit(page: Page): Promise<void> {
  const responsePromise = page.waitForResponse(
    (res) => res.url().includes('/api/approvals') && res.request().method() === 'POST',
    { timeout: 12_000 }
  );
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  await expect(page.getByRole('status').filter({ hasText: /Undo/i })).toHaveCount(0);
}

export const AXE_WCAG_22_AA_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa'
] as const;

export async function assertNoSeriousAxeViolations(page: Page, screenName: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags([...AXE_WCAG_22_AA_TAGS]).analyze();

  const seriousOrCritical = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical'
  );

  if (seriousOrCritical.length > 0) {
    const formatted = seriousOrCritical
      .map((violation) => {
        const nodes = violation.nodes
          .slice(0, 5)
          .map(
            (node) =>
              `    - target: ${node.target.join(', ')}\n      html: ${node.html}\n      summary: ${node.failureSummary ?? 'n/a'}`
          )
          .join('\n');
        return `  [${violation.impact?.toUpperCase()}] ${violation.id}: ${violation.help} (${violation.helpUrl})\n${nodes}`;
      })
      .join('\n');

    expect(
      seriousOrCritical,
      `Found ${seriousOrCritical.length} serious/critical WCAG 2.2 AA axe violation(s) on ${screenName} (${page.url()}):\n${formatted}`
    ).toEqual([]);
  }
}
