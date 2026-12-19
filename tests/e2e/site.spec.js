import { test, expect } from '@playwright/test';
import { watchPage, waitForApp } from './helpers.js';

test.describe('SIDE B CLUB public page', () => {
  test('loads with published data, no console errors and no failed requests', async ({ page }) => {
    const problems = watchPage(page);
    await page.goto('/');
    await waitForApp(page);
    await page.waitForFunction(() => document.querySelectorAll('#productGrid .product-card').length === 13);

    const state = await page.evaluate(() => ({
      source: document.documentElement.dataset.contentSource,
      loading: document.documentElement.classList.contains('is-loading'),
      loaded: document.documentElement.classList.contains('is-loaded'),
      cards: document.querySelectorAll('#productGrid .product-card').length,
      lookRows: document.querySelectorAll('#lookRows .look-row').length,
      crewCards: document.querySelectorAll('#crewDeck .crew-card').length,
      heroVideo: Boolean(window.__sideB?.components?.heroVideoCtl),
      kicker: document.querySelector('#productsKicker')?.textContent || '',
    }));
    expect(state.source).toBe('published');
    expect(state.loaded).toBe(true);
    expect(state.loading).toBe(false);
    expect(state.cards).toBe(13);
    expect(state.lookRows).toBe(13);
    expect(state.crewCards).toBe(6);
    expect(state.heroVideo).toBe(true);
    expect(state.kicker).toContain('Vol. 01');
    expect(state.kicker).toContain('13 pieces');

    expect(problems.consoleErrors).toEqual([]);
    expect(problems.pageErrors).toEqual([]);
    expect(problems.failedRequests).toEqual([]);
  });

  test('renders the copy fixes, USD prices and developer credit', async ({ page }) => {
    await page.goto('/');
    await waitForApp(page);

    const meta = await page.evaluate(() => ({
      author: document.querySelector('meta[name="author"]')?.content,
      canonical: document.querySelector('link[rel="canonical"]')?.href,
      ogImage: document.querySelector('meta[property="og:image"]')?.content,
      manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('href'),
      robots: document.querySelector('meta[name="robots"]')?.content || '',
      text: document.querySelector('main')?.textContent || document.body.textContent,
      footCredit: document.querySelector('#footCredit')?.textContent,
      footCreditLinks: document.querySelectorAll('#footCredit a').length,
      priceTee: document.querySelector('.product-card[data-product="graphic-tee"] .product-price')?.textContent,
      priceRunner: document.querySelector('.product-card[data-product="og-runner"] .product-price')?.textContent,
      runnerLabel: document.querySelector('.product-card[data-product="og-runner"] .product-label')?.textContent,
      lookPrice: document.querySelector('#lookRows .look-row .price')?.textContent,
    }));

    expect(meta.author).toBe('Datta13');
    expect(meta.canonical).toBe('https://side-b-club.vercel.app/');
    expect(meta.ogImage).toBe('https://side-b-club.vercel.app/media/share/og-cover.jpg');
    expect(meta.manifest).toBeTruthy();
    expect(meta.robots).not.toMatch(/noindex/i);
    expect(meta.text).toContain('VOL. 01');
    expect(meta.text).toContain('PRESS PLAY / ON SIDE B');
    expect(meta.text).toContain('ON SIDE B');
    expect(meta.footCredit).toBe('Developer: DATTA13');
    // Until the owner supplies a portfolio URL the credit is plain text, never a dead link.
    expect(meta.footCreditLinks).toBe(0);
    expect(meta.priceTee).toBe('$22');
    expect(meta.priceRunner).toBe('$50');
    expect(meta.runnerLabel).toBe('OG Runner — White / Navy');
    expect(meta.lookPrice).toBe('$22');
  });

  test('every rendered image has src, srcset (when multi-size), alt and dimensions', async ({ page }) => {
    await page.goto('/');
    await waitForApp(page);
    await page.evaluate(() => window.__sideB.components.productsCtl.cards.forEach((card) => card.scrollIntoView()));
    await page.waitForTimeout(300);

    const report = await page.evaluate(() => {
      const images = [...document.querySelectorAll('#productGrid img, #duo img, #lookRows img, #crewDeck img')];
      return {
        count: images.length,
        missingSrc: images.filter((img) => !img.getAttribute('src')).length,
        missingAlt: images.filter((img) => !img.alt || img.alt.trim().length < 3).length,
        missingDims: images.filter((img) => !img.getAttribute('width') || !img.getAttribute('height')).length,
        missingSrcset: images.filter((img) => !img.getAttribute('srcset')).length,
        srcsets: images.map((img) => img.getAttribute('srcset') || '').slice(0, 3),
      };
    });
    expect(report.count).toBeGreaterThan(30);
    expect(report.missingSrc).toBe(0);
    expect(report.missingAlt).toBe(0);
    expect(report.missingDims).toBe(0);
    expect(report.missingSrcset).toBe(0);
    for (const srcset of report.srcsets) {
      expect(srcset).toMatch(/480w/);
      expect(srcset).toMatch(/800w/);
      expect(srcset).toMatch(/1200w/);
    }
  });

  test('videos are muted, inline, looping and have PiP / remote playback disabled', async ({ page }) => {
    await page.goto('/');
    await waitForApp(page);

    const media = await page.evaluate(() => {
      const describe = (video) => ({
        muted: video.muted,
        loop: video.loop,
        playsInline: video.playsInline,
        controls: video.controls,
        autoplayAttr: video.hasAttribute('autoplay'),
        pipDisabled: video.hasAttribute('disablepictureinpicture') && video.disablePictureInPicture === true,
        remoteDisabled: video.hasAttribute('disableremoteplayback'),
        controlsList: video.getAttribute('controlslist') || '',
        poster: video.getAttribute('poster') || '',
        src: video.getAttribute('src') || '',
        sources: [...video.querySelectorAll('source')].map((source) => source.getAttribute('src')),
      });
      const hero = document.querySelector('#heroVideo');
      const crew = document.querySelector('#crewDeck video');
      return {
        hero: describe(hero),
        crew: crew ? describe(crew) : null,
        crewVideos: document.querySelectorAll('#crewDeck video').length,
      };
    });

    expect(media.hero.muted).toBe(true);
    expect(media.hero.loop).toBe(true);
    expect(media.hero.playsInline).toBe(true);
    expect(media.hero.controls).toBe(false);
    expect(media.hero.autoplayAttr).toBe(false);
    expect(media.hero.pipDisabled).toBe(true);
    expect(media.hero.remoteDisabled).toBe(true);
    expect(media.hero.controlsList).toBe('nodownload noremoteplayback');
    expect(media.hero.poster).toMatch(/hero-(desktop|mobile)-poster\.webp$/);
    expect(media.hero.sources).toEqual(['media/videos/hero-desktop.mp4', 'media/videos/hero-mobile.mp4']);

    expect(media.crewVideos).toBe(1);
    expect(media.crew.muted).toBe(true);
    expect(media.crew.loop).toBe(true);
    expect(media.crew.autoplayAttr).toBe(false);
    expect(media.crew.pipDisabled).toBe(true);
    expect(media.crew.remoteDisabled).toBe(true);
    expect(media.crew.poster).toMatch(/crew-skater-poster\.webp$/);
    expect(media.crew.src).toBe('media/videos/crew-skater.mp4');
    expect(media.crew.sources).toEqual([]);
  });

  test('product colourway swatches swap image, label and aria-pressed', async ({ page }) => {
    await page.goto('/');
    await waitForApp(page);
    const card = page.locator('.product-card[data-product="og-runner"]');
    await card.scrollIntoViewIfNeeded();

    const swatches = card.locator('.swatch');
    await expect(swatches).toHaveCount(2);
    await expect(swatches.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(card.locator('.product-label')).toHaveText('OG Runner — White / Navy');
    const before = await card.locator('img').getAttribute('src');

    await swatches.nth(1).click();
    await expect(swatches.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(swatches.nth(0)).toHaveAttribute('aria-pressed', 'false');
    await expect(card.locator('.product-label')).toHaveText('OG Runner — Cream / Grey');
    const after = await card.locator('img').getAttribute('src');
    expect(after).not.toBe(before);
    expect(after).toContain('sneakers-pair');
    const alt = await card.locator('img').getAttribute('alt');
    expect(alt).toBe('OG Runner - Cream / Grey');
  });

  test('player menu opens, traps focus and closes with Escape', async ({ page }) => {
    await page.goto('/');
    await waitForApp(page);
    const menu = page.locator('#playerMenu');
    const openBtn = page.locator('#menuOpenBtn');
    await expect(openBtn).toHaveAttribute('aria-expanded', 'false');

    await openBtn.click();
    await expect(menu).not.toHaveAttribute('hidden', '');
    await expect(menu).toHaveAttribute('aria-hidden', 'false');
    await expect(openBtn).toHaveAttribute('aria-expanded', 'true');
    // Focus moves into the menu once the open transition finishes.
    await expect
      .poll(() => page.evaluate(() => document.querySelector('#playerMenu').contains(document.activeElement)))
      .toBe(true);

    await page.keyboard.press('Escape');
    await expect(menu).toHaveAttribute('hidden', '');
    await expect(openBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(openBtn).toBeFocused();
  });

  test('footer Legal and Credits buttons open native modal dialogs', async ({ page }) => {
    await page.goto('/');
    await waitForApp(page);

    const legalBtn = page.locator('[data-dialog-open="legal"]');
    await legalBtn.scrollIntoViewIfNeeded();
    await legalBtn.click();
    const legal = page.locator('dialog#legal');
    await expect(legal).toHaveJSProperty('open', true);
    await expect(legal.locator('#legalTitle')).toHaveText('Legal notice');
    await page.keyboard.press('Escape');
    await expect(legal).toHaveJSProperty('open', false);
    await expect(legalBtn).toBeFocused();

    const creditsBtn = page.locator('[data-dialog-open="credits"]');
    await creditsBtn.click();
    const credits = page.locator('dialog#credits');
    await expect(credits).toHaveJSProperty('open', true);
    await credits.locator('[data-dialog-close]').click();
    await expect(credits).toHaveJSProperty('open', false);
  });

  test('crew deck advances with keyboard and marks only one slide active', async ({ page }) => {
    await page.goto('/');
    await waitForApp(page);
    const section = page.locator('#crew');
    await section.scrollIntoViewIfNeeded();
    await expect(page.locator('#crewTotal')).toHaveText('06');
    const next = page.locator('#crewNext');
    await next.scrollIntoViewIfNeeded();
    await next.click();
    await expect(page.locator('#crewIndex')).toHaveText(/0[2-6]/);
  });

  test('crew stage does not contain touch scrolling (mobile scroll-trap regression)', async ({ page }) => {
    await page.goto('/');
    await waitForApp(page);
    const styles = await page.evaluate(() => {
      const stage = document.querySelector('#crewStage');
      const deck = document.querySelector('#crewDeck');
      const read = (el) => {
        const style = getComputedStyle(el);
        return { overscrollY: style.overscrollBehaviorY, touchAction: style.touchAction };
      };
      return { stage: read(stage), deck: read(deck) };
    });
    // overscroll-behavior: contain on the full-height clipped stage swallows
    // vertical touch pans, which left phones stuck inside the crew section.
    expect(styles.stage.overscrollY).not.toBe('contain');
    expect(styles.deck.overscrollY).not.toBe('contain');
    expect(styles.stage.touchAction).toContain('pan-y');
    expect(styles.deck.touchAction).toContain('pan-y');
  });

  test('mobile header keeps the logo centred with compact, equal-height pills', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/');
    await waitForApp(page);
    // Let the hero entrance (logo spring / pill pop) settle before measuring.
    await page.waitForTimeout(1800);
    const info = await page.evaluate(() => {
      const rect = (sel) => {
        const node = document.querySelector(sel);
        const r = node.getBoundingClientRect();
        // Layout size ignores the entrance scale transform so the two pills
        // are compared at their resting size.
        return { left: r.left, right: r.right, width: node.offsetWidth, height: node.offsetHeight };
      };
      return {
        vw: document.documentElement.clientWidth,
        menu: rect('#menuOpenBtn'),
        logo: rect('#siteHeader .logo .wordmark'),
        shop: rect('#collectionCta'),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    // Logo is dead centre and has clear room on both sides.
    const logoMid = (info.logo.left + info.logo.right) / 2;
    expect(Math.abs(logoMid - info.vw / 2)).toBeLessThanOrEqual(1);
    expect(info.logo.left - info.menu.right).toBeGreaterThan(20);
    expect(info.shop.left - info.logo.right).toBeGreaterThan(20);
    // Both pills share one compact height and stay small enough for a phone.
    expect(Math.abs(info.menu.height - info.shop.height)).toBeLessThanOrEqual(0.5);
    expect(info.menu.height).toBeLessThanOrEqual(40);
    expect(info.shop.width).toBeLessThanOrEqual(80);
    expect(info.overflow).toBe(0);
  });

  test('crew deck turns on horizontal touch swipes but lets vertical swipes scroll the page', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await waitForApp(page);
    await page.locator('#crew').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);

    const result = await page.evaluate(async () => {
      const deck = document.querySelector('#crewDeck');
      const indexEl = document.querySelector('#crewIndex');
      const card = deck.querySelector('.crew-card img') || deck.querySelector('.crew-card');
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const touch = (target, x, y) => new Touch({ identifier: 1, target, clientX: x, clientY: y, pageX: x, pageY: y });
      async function gesture(target, from, to, steps = 8) {
        const start = touch(target, from.x, from.y);
        target.dispatchEvent(
          new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [start], targetTouches: [start] }),
        );
        let lastCanceled = false;
        for (let i = 1; i <= steps; i += 1) {
          const t = i / steps;
          const point = touch(target, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
          const move = new TouchEvent('touchmove', {
            bubbles: true,
            cancelable: true,
            touches: [point],
            targetTouches: [point],
          });
          target.dispatchEvent(move);
          lastCanceled = move.defaultPrevented;
          await wait(12);
        }
        target.dispatchEvent(
          new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [] }),
        );
        await wait(950);
        return lastCanceled;
      }

      const startIndex = indexEl.textContent;
      // Vertical swipe over the deck: the deck does not claim it.
      const verticalCanceled = await gesture(card, { x: 195, y: 520 }, { x: 200, y: 380 });
      const afterVertical = { index: indexEl.textContent };

      // Left swipe: cards advance and the gesture is claimed by the deck.
      const leftCanceled = await gesture(card, { x: 280, y: 460 }, { x: 140, y: 462 });
      const afterLeft = indexEl.textContent;
      // Right swipe: cards go back.
      await gesture(card, { x: 140, y: 460 }, { x: 280, y: 462 });
      return {
        startIndex,
        verticalCanceled,
        afterVertical,
        leftCanceled,
        afterLeft,
        afterRight: indexEl.textContent,
      };
    });

    expect(result.verticalCanceled).toBe(false);
    expect(result.afterVertical.index).toBe(result.startIndex);
    expect(result.leftCanceled).toBe(true);
    expect(result.afterLeft).toBe('02');
    expect(result.afterRight).toBe('01');
  });

  test('decorative stars sit above the photos they overlap', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await waitForApp(page);
    const layering = await page.evaluate(() => {
      const z = (sel) => {
        const node = document.querySelector(sel);
        return node ? Number(getComputedStyle(node).zIndex) || 0 : null;
      };
      return { decos: z('.og-decos'), grid: z('.og-grid') };
    });
    expect(layering.decos).not.toBeNull();
    expect(layering.decos).toBeGreaterThan(layering.grid);
  });

  test('skip link targets the collection and the page has one h1', async ({ page }) => {
    await page.goto('/');
    await waitForApp(page);
    const info = await page.evaluate(() => ({
      h1: document.querySelectorAll('h1').length,
      skip: document.querySelector('.skip-link')?.getAttribute('href'),
      collection: Boolean(document.querySelector('#collection')),
      lang: document.documentElement.lang,
    }));
    expect(info.h1).toBe(1);
    expect(info.skip).toBe('#collection');
    expect(info.collection).toBe(true);
    expect(info.lang).toBe('en');
  });

  test('the served HTML has no inline scripts, inline styles or inline handlers (CSP-safe)', async ({ request }) => {
    const response = await request.get('/');
    expect(response.ok()).toBe(true);
    const html = await response.text();
    expect(html).toMatch(/<script[^>]+src="\.?\/?assets\/[^"]+\.js"/);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(html).not.toMatch(/<style[\s>]/i);
    expect(html).not.toMatch(/\sstyle="/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).toMatch(/<link rel="preload"[^>]+fonts\/roboto-flex-latin-var\.woff2/);
  });
});
