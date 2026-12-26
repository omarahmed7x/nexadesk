import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test as setup } from '@playwright/test';

const STATE = 'e2e/.auth/owner.json';
const email = process.env.PW_EMAIL ?? 'demo.owner@nexadesk.dev';
const password = process.env.PW_PASSWORD ?? '';

/**
 * Signs in once and saves the session, so the other suites start authenticated instead of each
 * repeating the login form. The demo seed (prisma/seed-demo.ts) creates this account; its password
 * is whatever DEMO_PASSWORD was set to when the seed ran.
 */
setup('sign in as the demo owner', async ({ page }) => {
  setup.skip(!password, 'PW_PASSWORD is not set, so the demo owner cannot be signed in');

  await page.goto('/login');
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();

  // The shell only renders for a signed-in session, so the navigation is the proof of login.
  await expect(page.getByRole('navigation').first()).toBeVisible({ timeout: 20_000 });

  mkdirSync(dirname(STATE), { recursive: true });
  await page.context().storageState({ path: STATE });
});
