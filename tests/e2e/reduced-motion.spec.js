import { test, expect } from '@playwright/test';
import { watchPage, waitForApp } from './helpers.js';

test.describe('prefers-reduced-motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('shows posters only, never autoplays video and tears down motion', async ({ page }) => {
    const problems = watchPage(page);
    await page.goto('/');
    await waitForApp(page);
    await page.waitForTimeout(600);

    const state = await page.evaluate(() => {
      const hero = document.querySelector('#heroVideo');
      const crew = document.querySelector('#crewDeck video');
      return {
        classSet: document.documentElement.classList.contains('is-reduced-motion'),
        heroPaused: hero.paused,
        heroPreload: hero.getAttribute('preload'),
        heroPoster: hero.getAttribute('poster'),
        crewPaused: crew.paused,
        crewPreload: crew.getAttribute('preload'),
        crewPoster: crew.getAttribute('poster'),
        scrollTriggers: Boolean(window.__sideB?.components?.choreography),
        reducedClass: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      };
    });

    expect(state.classSet).toBe(true);
    expect(state.reducedClass).toBe(true);
    expect(state.heroPaused).toBe(true);
    expect(state.heroPreload).toBe('none');
    expect(state.heroPoster).toMatch(/hero-(desktop|mobile)-poster\.webp$/);
    expect(state.crewPaused).toBe(true);
    expect(state.crewPreload).toBe('none');
    expect(state.crewPoster).toMatch(/crew-skater-poster\.webp$/);

    // Content is still fully rendered under reduced motion.
    await expect(page.locator('#productGrid .product-card')).toHaveCount(13);
    await expect(page.locator('#crewDeck .crew-card')).toHaveCount(6);
    expect(problems.consoleErrors).toEqual([]);
    expect(problems.pageErrors).toEqual([]);
  });

  test('crew next/prev still works without motion', async ({ page }) => {
    await page.goto('/');
    await waitForApp(page);
    const next = page.locator('#crewNext');
    await next.scrollIntoViewIfNeeded();
    const before = await page.locator('#crewIndex').textContent();
    await next.click();
    await page.waitForTimeout(300);
    const after = await page.locator('#crewIndex').textContent();
    expect(after).not.toBe(before);
  });
});
