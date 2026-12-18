import { test, expect } from '@playwright/test';

test.describe('admin entry point', () => {
  test('serves /admin/ as a separate noindex app with a sign-in screen', async ({ page, request }) => {
    const pageErrors = [];
    const adminRequests = [];
    page.on('pageerror', (error) => pageErrors.push(error.message || String(error)));
    page.on('request', (req) => adminRequests.push(new URL(req.url()).pathname));

    const response = await page.goto('/admin/');
    expect(response?.ok()).toBe(true);
    await expect(page).toHaveTitle('SIDE B CLUB — Admin');

    const meta = await page.evaluate(() => ({
      robots: document.querySelector('meta[name="robots"]')?.content || '',
      referrer: document.querySelector('meta[name="referrer"]')?.content || '',
      hasRoot: Boolean(document.querySelector('#adminRoot')),
    }));
    expect(meta.robots).toMatch(/noindex/);
    expect(meta.robots).toMatch(/nofollow/);
    expect(meta.referrer).toBe('no-referrer');
    expect(meta.hasRoot).toBe(true);

    // Unauthenticated visitors only ever see the sign-in screen.
    const login = page.locator('#adminRoot .login');
    await expect(login).toBeVisible();
    await expect(login.locator('h1')).toContainText('Admin');
    const link = login.locator('a.btn');
    await expect(link).toHaveText('Sign in with GitHub');
    await expect(link).toHaveAttribute('href', '/api/admin/login');
    await expect(page.locator('#adminRoot input, #adminRoot button, #adminRoot table')).toHaveCount(0);

    // The admin bundle is completely separate from the public site bundle.
    const scripts = await page.evaluate(() =>
      [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')),
    );
    expect(scripts.length).toBeGreaterThan(0);
    for (const src of scripts) expect(src).toMatch(/^\/admin\/assets\//);
    expect(adminRequests.some((path) => /^\/assets\/main-/.test(path))).toBe(false);

    // No inline scripts or handlers in the admin HTML either.
    const html = await (await request.get('/admin/')).text();
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/<style[\s>]/i);
    expect(pageErrors).toEqual([]);
  });

  test('shows an error message for an OAuth failure redirect', async ({ page }) => {
    await page.goto('/admin/?error=forbidden');
    await expect(page.locator('#adminRoot .login')).toBeVisible();
    await expect(page.locator('#adminRoot .login [role="alert"]')).toHaveText(
      'That GitHub account is not allowed to use this admin.',
    );
    await expect(page.locator('#adminRoot a.btn')).toHaveAttribute('href', '/api/admin/login');
  });
});
