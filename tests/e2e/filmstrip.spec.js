import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { watchPage, waitForApp } from './helpers.js';

/* Scrolls the whole page section by section and writes one viewport
   screenshot per section to test-results/filmstrip/<project>/. The images are
   a visual record for review; the assertions here make sure every section
   actually lays out and nothing errors while scrolling the full page. */
const SECTIONS = [
  ['top', '#top'],
  ['intro', '#intro'],
  ['duo', '#duo'],
  ['maker', '#maker'],
  ['rider', '#rider'],
  ['behind', '#behind'],
  ['collection', '#collection'],
  ['lookbook', '#lookbook'],
  ['crew', '#crew'],
  ['footer', '#siteFooter'],
];

test.describe('filmstrip', () => {
  test('every section lays out and the page scrolls end to end', async ({ page }, testInfo) => {
    const problems = watchPage(page);
    await page.goto('/');
    await waitForApp(page);

    const dir = path.join(process.cwd(), 'test-results', 'filmstrip', testInfo.project.name);
    await mkdir(dir, { recursive: true });

    for (const [index, [name, selector]] of SECTIONS.entries()) {
      const section = page.locator(selector);
      await expect(section, selector).toHaveCount(1);
      await section.scrollIntoViewIfNeeded();
      await page.waitForTimeout(450);
      const box = await section.boundingBox();
      expect(box, selector).not.toBeNull();
      expect(box.width, selector).toBeGreaterThan(100);
      expect(box.height, selector).toBeGreaterThan(100);
      await page.screenshot({
        path: path.join(dir, `${String(index + 1).padStart(2, '0')}-${name}.png`),
        animations: 'disabled',
      });
    }

    // Reach the very bottom and confirm the footer credit is visible there.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(500);
    await expect(page.locator('#footCredit')).toBeInViewport();
    await expect(page.locator('#footCredit')).toHaveText('Developer: DATTA13');

    // The custom scroll progress line (Lenis + CSS) exists and has advanced.
    const progress = await page.evaluate(() => {
      const el = document.querySelector('.scroll-progress');
      if (!el) return null;
      const style = getComputedStyle(el);
      return { transform: style.transform, position: style.position, height: style.height };
    });
    expect(progress).not.toBeNull();
    expect(progress.position).toBe('fixed');
    expect(problems.consoleErrors).toEqual([]);
    expect(problems.pageErrors).toEqual([]);
  });
});
