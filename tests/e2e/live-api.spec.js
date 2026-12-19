import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { watchPage, waitForApp } from './helpers.js';

/* The public site prefers /api/public (live published content + manifest).
   These tests mock that endpoint to prove the page uses it over the build-time
   static files and falls back cleanly when it is not available. */

const root = resolve(import.meta.dirname, '../..');
const seedDoc = () => JSON.parse(readFileSync(resolve(root, 'content/content.seed.json'), 'utf8'));
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test.describe('live public content API', () => {
  test('renders the content and media URLs from /api/public, not the static build files', async ({ page }) => {
    const problems = watchPage(page);
    await page.route('https://res.cloudinary.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL_PNG }),
    );
    const content = seedDoc();
    content.version = 42;
    content.products[0] = { ...content.products[0], name: 'Live API Tee', price: 33 };
    const cloudinaryUrl =
      'https://res.cloudinary.com/demo-cloud/image/upload/c_limit,w_1200,q_auto,f_webp,fl_strip_profile/v7/side-b-club/slots/product-graphic-tee-photo-abcd1234.webp';
    const manifest = {
      generatedAt: '2026-12-19T12:00:00.000Z',
      slots: {
        'product.graphic-tee.photo': {
          kind: 'image',
          source: 'managed',
          src: cloudinaryUrl,
          width: 1200,
          height: 800,
          sources: [{ w: 1200, webp: cloudinaryUrl }],
        },
      },
    };
    let apiCalls = 0;
    await page.route('**/api/public', (route) => {
      apiCalls += 1;
      return route.fulfill({ json: { content, manifest } });
    });

    await page.goto('/');
    await waitForApp(page);
    const state = await page.evaluate(() => {
      const card = document.querySelector('.product-card[data-product="graphic-tee"]');
      return {
        source: document.documentElement.dataset.contentSource,
        name: card?.querySelector('.product-label')?.textContent?.trim(),
        price: card?.querySelector('.product-price')?.textContent?.trim(),
        imgSrc: card?.querySelector('img')?.getAttribute('src'),
      };
    });
    expect(apiCalls).toBe(1);
    expect(state.source).toBe('published');
    expect(state.name).toBe('Live API Tee');
    expect(state.price).toBe('$33');
    expect(state.imgSrc).toBe(cloudinaryUrl);
    expect(problems.consoleErrors).toEqual([]);
    expect(problems.pageErrors).toEqual([]);
  });

  test('falls back to the static build files when /api/public returns an error', async ({ page }) => {
    const problems = watchPage(page);
    await page.route('**/api/public', (route) => route.fulfill({ status: 503, json: { code: 'unavailable' } }));
    await page.goto('/');
    await waitForApp(page);
    const state = await page.evaluate(() => {
      const card = document.querySelector('.product-card[data-product="graphic-tee"]');
      return {
        source: document.documentElement.dataset.contentSource,
        cards: document.querySelectorAll('#productGrid .product-card').length,
        name: card?.querySelector('.product-label')?.textContent?.trim(),
      };
    });
    expect(state.source).toBe('published');
    expect(state.cards).toBe(13);
    expect(state.name).toBe('SIDE B Graphic Tee');
    expect(problems.pageErrors).toEqual([]);
  });
});
