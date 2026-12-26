import { expect, test } from '@playwright/test';

/**
 * TST-20: every page at mobile width.
 *
 * Each route is opened at the two widths the design system names for phones (360 and 390), and the
 * test asks three things of every one of them: the page renders its main region, it does not scroll
 * sideways, and the browser logged no error while it did. Desktop routes are checked too, because a
 * layout that only breaks on a phone is the failure this requirement exists to catch.
 */
const ROUTES = [
  '/',
  '/tickets',
  '/customers',
  '/users',
  '/roles',
  '/departments',
  '/conversations',
  '/knowledge-base',
  '/reports',
  '/reports/tickets',
  '/reports/sla',
  '/sla',
  '/sla/breaches',
  '/billing',
  '/billing/plans',
  '/billing/invoices',
  '/files',
  '/settings',
  '/audit-logs',
  '/sessions'
];

const WIDTHS = [
  { name: 'small phone', width: 360, height: 640 },
  { name: 'phone', width: 390, height: 844 }
];

for (const viewport of WIDTHS) {
  test.describe(`every page at ${viewport.name} (${viewport.width}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height }, isMobile: true, hasTouch: true });

    for (const route of ROUTES) {
      test(`${route} renders without sideways scrolling`, async ({ page }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));

        await page.goto(route);
        await page.waitForLoadState('networkidle');

        await expect(page.locator('main')).toBeVisible();

        const overflow = await page.evaluate(() => {
          const element = document.scrollingElement ?? document.documentElement;
          return element.scrollWidth - element.clientWidth;
        });
        expect(overflow, `${route} scrolls sideways at ${viewport.width}px`).toBeLessThanOrEqual(1);
        expect(errors, `${route} threw in the browser`).toEqual([]);
      });
    }
  });
}
