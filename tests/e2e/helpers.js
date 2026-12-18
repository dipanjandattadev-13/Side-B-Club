/* Small Playwright helpers shared by the e2e specs. */

/** Start collecting console errors, page errors and failed requests for a page. */
export function watchPage(page) {
  const problems = { consoleErrors: [], pageErrors: [], failedRequests: [] };
  page.on('console', (message) => {
    if (message.type() === 'error') problems.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => problems.pageErrors.push(error.message || String(error)));
  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText || 'failed';
    // Aborted media preloads are normal when the page navigates or scrolls.
    if (!/ERR_ABORTED/.test(failure)) problems.failedRequests.push(`${request.method()} ${request.url()} (${failure})`);
  });
  return problems;
}

/** Wait until the loader has released and the app has finished wiring itself. */
export async function waitForApp(page) {
  await page.waitForFunction(
    () => document.documentElement.classList.contains('is-loaded') && Boolean(window.__sideB),
    null,
    { timeout: 20_000 },
  );
  await page.waitForFunction(
    () => {
      const loader = document.querySelector('#siteLoader');
      if (!loader) return true;
      return getComputedStyle(loader).visibility === 'hidden';
    },
    null,
    { timeout: 5_000 },
  );
}
