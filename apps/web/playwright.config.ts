import { defineConfig, devices } from '@playwright/test';

/**
 * The browser layer the specification asks for (PART 3, PART 4.6, PART 5.5).
 *
 * These tests do not start the application: they run against a stack that is already up, so the
 * same suite works against `pnpm dev` on a laptop and against the composed stack in CI. Point it
 * somewhere else with PW_BASE_URL.
 *
 * The demo owner's password is read from the environment (PW_PASSWORD, the same value the demo
 * seed was run with). Without it the sign-in setup step is skipped and the authenticated suites
 * fail loudly rather than silently passing on a login screen.
 */
const baseURL = process.env.PW_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off'
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], storageState: 'e2e/.auth/owner.json' },
      dependencies: ['setup']
    }
  ]
});
