import { test, expect } from '@playwright/test';
import { watchPage, waitForApp } from './helpers.js';

/* Offline / first-checkout behaviour: if the generated JSON files are not
   served (build never synced, static hosting, network failure), the page must
   fall back to the committed seed content and seed media paths. */
test.describe('seed fallback without generated data', () => {
  test('renders the full catalogue from committed seed files', async ({ page }) => {
    const problems = watchPage(page);
    // Static hosts without the generated files answer with an HTML page (or a
    // 404); the loader must treat that as "no data" and use the committed seed.
    const notJson = (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>not found</p>' });
    await page.route('**/content/content.generated.json', notJson);
    await page.route('**/media/media-manifest.json', notJson);

    await page.goto('/');
    await waitForApp(page);
    await page.waitForFunction(() => document.querySelectorAll('#productGrid .product-card').length === 13);

    const state = await page.evaluate(() => {
      const first = document.querySelector('.product-card[data-product="graphic-tee"]');
      const img = first?.querySelector('img');
      return {
        source: document.documentElement.dataset.contentSource,
        cards: document.querySelectorAll('#productGrid .product-card').length,
        lookRows: document.querySelectorAll('#lookRows .look-row').length,
        crewCards: document.querySelectorAll('#crewDeck .crew-card').length,
        price: first?.querySelector('.product-price')?.textContent,
        name: first?.querySelector('.product-label')?.textContent,
        imgSrc: img?.getAttribute('src'),
        imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
        heroPoster: document.querySelector('#heroVideo')?.getAttribute('poster'),
        heroSource: document.querySelector('#heroVideo source')?.getAttribute('src'),
        crewPoster: document.querySelector('#crewDeck video')?.getAttribute('poster'),
        duo: document.querySelector('#duoLeft')?.getAttribute('src'),
      };
    });

    expect(state.source).toBe('seed');
    expect(state.cards).toBe(13);
    expect(state.lookRows).toBe(13);
    expect(state.crewCards).toBe(6);
    expect(state.price).toBe('$22');
    expect(state.name).toBe('SIDE B Graphic Tee');
    expect(state.imgSrc).toBe('media/photos/tee-basic.jpg');
    expect(state.heroPoster).toMatch(/^media\/photos\/hero-(desktop|mobile)-poster\.webp$/);
    expect(state.heroSource).toBe('media/videos/hero-desktop.mp4');
    expect(state.crewPoster).toBe('media/photos/crew-skater-poster.webp');
    expect(state.duo).toBe('media/photos/skate-pink.jpg');

    // Scroll the first card into view and wait for the seed jpg to decode.
    await page.locator('.product-card[data-product="graphic-tee"]').scrollIntoViewIfNeeded();
    await expect
      .poll(
        () =>
          page.evaluate(
            () => document.querySelector('.product-card[data-product="graphic-tee"] img')?.naturalWidth || 0,
          ),
        {
          timeout: 10_000,
        },
      )
      .toBeGreaterThan(0);

    expect(problems.consoleErrors).toEqual([]);
    expect(problems.pageErrors).toEqual([]);
  });
});
