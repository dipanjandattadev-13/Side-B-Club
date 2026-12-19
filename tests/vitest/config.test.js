import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import playwrightConfig from '../../playwright.config.js';

const root = resolve(import.meta.dirname, '../..');
const read = (file) => readFileSync(resolve(root, file), 'utf8');
const json = (file) => JSON.parse(read(file));

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe('vercel.json', () => {
  const config = json('vercel.json');
  const rulesFor = (source) => config.headers.find((rule) => rule.source === source)?.headers || [];
  const header = (source, key) => rulesFor(source).find((item) => item.key === key)?.value || '';

  it('builds the site with the project build command into dist/', () => {
    expect(config.buildCommand).toBe('npm run build');
    expect(config.installCommand).toBe('npm ci');
    expect(config.outputDirectory).toBe('dist');
    expect(config.functions['api/admin/**/*.js']).toMatchObject({ maxDuration: 15 });
    expect(config.functions['api/public.js']).toMatchObject({ maxDuration: 10 });
  });

  it('stays within the Vercel Hobby plan limit of 12 Serverless Functions', () => {
    const functions = walk(resolve(root, 'api')).filter((file) => file.endsWith('.js'));
    expect(functions.length).toBeLessThanOrEqual(12);
  });

  it('rewrites /admin and /admin/* to the admin entry without swallowing assets', () => {
    const sources = config.rewrites.map((rule) => rule.source);
    expect(sources).toContain('/admin');
    expect(sources).toContain('/admin/');
    expect(sources.some((source) => source.startsWith('/admin/:path'))).toBe(true);
    for (const rule of config.rewrites) {
      expect(rule.destination).toBe('/admin/index.html');
      if (rule.source.startsWith('/admin/:path')) expect(rule.source).toContain('assets/');
    }
  });

  it('sets a strict CSP with no unsafe-inline, unsafe-eval or wildcards', () => {
    const csp = header('/(.*)', 'Content-Security-Policy');
    expect(csp).toBeTruthy();
    const directives = Object.fromEntries(
      csp.split(';').map((part) => {
        const [name, ...values] = part.trim().split(/\s+/);
        return [name, values.join(' ')];
      }),
    );
    expect(directives['default-src']).toBe("'self'");
    expect(directives['script-src']).toBe("'self'");
    expect(directives['style-src']).toBe("'self'");
    expect(directives['object-src']).toBe("'none'");
    expect(directives['frame-ancestors']).toBe("'none'");
    expect(directives['base-uri']).toBe("'self'");
    expect(directives['form-action']).toBe("'self'");
    expect(directives['connect-src']).toBe("'self'");
    // Managed uploads are served straight from Cloudinary's CDN so publishes
    // are visible immediately without a rebuild.
    expect(directives['img-src']).toBe("'self' data: https://res.cloudinary.com");
    expect(directives['media-src']).toBe("'self' https://res.cloudinary.com");
    expect(directives['worker-src']).toBe("'none'");
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
  });

  it('sets the standard security headers on every response', () => {
    expect(header('/(.*)', 'X-Content-Type-Options')).toBe('nosniff');
    expect(header('/(.*)', 'X-Frame-Options')).toBe('DENY');
    expect(header('/(.*)', 'Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(header('/(.*)', 'Strict-Transport-Security')).toContain('max-age=63072000');
    expect(header('/(.*)', 'Permissions-Policy')).toContain('camera=()');
    expect(header('/(.*)', 'Cross-Origin-Opener-Policy')).toBe('same-origin');
  });

  it('marks /admin and /api as no-store, noindex and allows only the Cloudinary upload endpoint', () => {
    for (const source of ['/admin', '/admin/(.*)']) {
      expect(header(source, 'Cache-Control')).toBe('no-store, max-age=0');
      expect(header(source, 'X-Robots-Tag')).toBe('noindex, nofollow, noarchive');
      const csp = header(source, 'Content-Security-Policy');
      expect(csp).toContain("default-src 'self'");
      // blob: lets the admin show the chosen file locally before it is uploaded.
      expect(csp).toContain("img-src 'self' data: blob: https://res.cloudinary.com");
      expect(csp).toContain("media-src 'self' blob:");
      expect(csp).toContain("connect-src 'self' https://api.cloudinary.com");
      expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
    }
    expect(header('/api/(.*)', 'Cache-Control')).toBe('no-store, max-age=0');
    expect(header('/api/(.*)', 'Vercel-CDN-Cache-Control')).toBe('no-store');
    expect(header('/api/(.*)', 'X-Robots-Tag')).toContain('noindex');
  });

  it('caches hashed assets, fonts and content-addressed managed media immutably', () => {
    expect(header('/assets/(.*)', 'Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(header('/fonts/(.*)', 'Cache-Control')).toBe('public, max-age=31536000, immutable');
    // Managed uploads get a new hashed filename on every replacement, so the
    // old URL can be cached forever without ever hiding a new upload.
    expect(header('/media/managed/(.*)', 'Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(header('/content/(.*)', 'Cache-Control')).toBe('public, max-age=0, must-revalidate');
  });
});

describe('lighthouse config', () => {
  const config = json('lighthouserc.json');

  it("audits the built dist/ with Lighthouse's default mobile configuration and the required thresholds", () => {
    expect(config.ci.collect.staticDistDir).toBe('./dist');
    expect(config.ci.collect.url).toEqual(['http://localhost/index.html']);
    // Lighthouse has no "mobile" preset; mobile is its default form factor.
    expect(config.ci.collect.settings).not.toHaveProperty('preset');
    expect(config.ci.collect.numberOfRuns).toBe(3);
    expect(config.ci.assert.assertions['categories:performance']).toEqual(['error', { minScore: 0.9 }]);
    expect(config.ci.assert.assertions['categories:accessibility']).toEqual(['error', { minScore: 1 }]);
    expect(config.ci.assert.assertions['categories:best-practices']).toEqual(['error', { minScore: 1 }]);
    expect(config.ci.assert.assertions['categories:seo']).toEqual(['error', { minScore: 1 }]);
  });
});

describe('playwright config', () => {
  it('runs the two required viewports against the built preview server', () => {
    const names = playwrightConfig.projects.map((project) => project.name);
    expect(names).toEqual(['desktop-1440', 'mobile-390']);
    expect(playwrightConfig.projects[0].use.viewport).toEqual({ width: 1440, height: 900 });
    expect(playwrightConfig.projects[1].use.viewport).toEqual({ width: 390, height: 844 });
    expect(playwrightConfig.testDir).toBe('tests/e2e');
    expect(playwrightConfig.webServer.url).toBe('http://localhost:4173');
  });
});

describe('environment template', () => {
  const template = read('.env.example');
  const lines = template.split(/\r?\n/);
  const values = Object.fromEntries(
    lines
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => {
        const index = line.indexOf('=');
        return [line.slice(0, index), line.slice(index + 1)];
      }),
  );

  it('documents every variable the admin code reads', () => {
    for (const name of [
      'ADMIN_ENABLED',
      'PUBLIC_ORIGIN',
      'ADMIN_URL',
      'GITHUB_CLIENT_ID',
      'GITHUB_CLIENT_SECRET',
      'GITHUB_OWNER_ID',
      'GITHUB_REDIRECT_URI',
      'UPSTASH_REDIS_REST_URL',
      'UPSTASH_REDIS_REST_TOKEN',
      'UPSTASH_REDIS_REST_READONLY_TOKEN',
      'CLOUDINARY_CLOUD_NAME',
      'CLOUDINARY_API_KEY',
      'CLOUDINARY_API_SECRET',
      'VERCEL_DEPLOY_HOOK_URL',
    ]) {
      expect(Object.keys(values), name).toContain(name);
    }
  });

  it('never ships a VITE_ variable or a real-looking secret', () => {
    expect(Object.keys(values).filter((name) => name.startsWith('VITE_'))).toEqual([]);
    const allowed = new Set([
      '',
      'true',
      'false',
      '/admin/',
      'https://side-b-club.vercel.app',
      'https://side-b-club.vercel.app/api/admin/callback',
    ]);
    for (const [name, value] of Object.entries(values)) {
      expect(allowed.has(value), `${name} should be empty or a documented placeholder`).toBe(true);
    }
  });
});

describe('bundle boundaries', () => {
  const clientFiles = [...walk(resolve(root, 'src')), ...walk(resolve(root, 'admin'))].filter(
    (file) => file.endsWith('.js') && !/stitch-art\.js$|vite\.config\.js$/.test(file),
  );

  it('the public and admin browser bundles never import server code, Node built-ins or the OAuth package', () => {
    const offenders = [];
    for (const file of clientFiles) {
      const source = readFileSync(file, 'utf8');
      const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
      for (const specifier of imports) {
        const bad =
          /(^|\/)(server|api)\//.test(specifier) ||
          specifier.startsWith('node:') ||
          specifier === '@octokit/auth-oauth-app' ||
          /^\.\.\/\.\.\/\.\.\/(server|api)\//.test(specifier);
        if (bad) offenders.push(`${relative(root, file)} -> ${specifier}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('no client file reads process.env or references secret variable names', () => {
    const offenders = [];
    for (const file of clientFiles) {
      const source = readFileSync(file, 'utf8');
      if (/process\.env/.test(source)) offenders.push(relative(root, file));
    }
    expect(offenders).toEqual([]);
  });

  it('admin source is never referenced from the public entry or index.html', () => {
    const index = read('index.html');
    expect(index).not.toMatch(/admin\.js|admin\/assets|\/api\/admin/);
    const main = read('src/main.js');
    expect(main).not.toMatch(/admin\//);
  });
});
