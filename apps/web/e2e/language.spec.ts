import { expect, test } from '@playwright/test';

/**
 * TST-19: changing the language mid-work, and switching between RTL and LTR.
 *
 * The assertions are on the document itself (dir and lang) and on the direction surviving a
 * navigation and a reload, because that is what the requirement is about. Text is compared before
 * and after to prove the interface re-rendered, without hard-coding either language's strings.
 */
test.describe('language and direction (TST-19)', () => {
  test('switches Arabic to English and back without leaving the page', async ({ page }) => {
    await page.goto('/');

    const html = page.locator('html');
    await expect(html).toHaveAttribute('dir', 'rtl');
    await expect(html).toHaveAttribute('lang', 'ar');
    const arabicText = await page.getByRole('navigation').first().innerText();

    // In Arabic the switch offers English, and in English it offers Arabic.
    await page.getByRole('button', { name: 'EN' }).click();
    await expect(html).toHaveAttribute('dir', 'ltr');
    await expect(html).toHaveAttribute('lang', 'en');
    const englishText = await page.getByRole('navigation').first().innerText();
    expect(englishText).not.toEqual(arabicText);

    await page.getByRole('button', { name: 'ع' }).click();
    await expect(html).toHaveAttribute('dir', 'rtl');
    await expect(html).toHaveAttribute('lang', 'ar');
  });

  test('keeps the chosen language across a navigation and a reload', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'EN' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

    await page.goto('/tickets');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('does not scroll sideways in either direction', async ({ page }) => {
    for (const route of ['/', '/tickets', '/customers', '/reports']) {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => {
        const element = document.scrollingElement ?? document.documentElement;
        return element.scrollWidth - element.clientWidth;
      });
      expect(overflow, `${route} overflows horizontally in Arabic`).toBeLessThanOrEqual(1);

      await page.getByRole('button', { name: 'EN' }).click();
      await page.waitForLoadState('networkidle');
      const overflowEnglish = await page.evaluate(() => {
        const element = document.scrollingElement ?? document.documentElement;
        return element.scrollWidth - element.clientWidth;
      });
      expect(overflowEnglish, `${route} overflows horizontally in English`).toBeLessThanOrEqual(1);
      await page.getByRole('button', { name: 'ع' }).click();
    }
  });
});
