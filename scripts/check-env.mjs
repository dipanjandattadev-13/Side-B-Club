/* SIDE B CLUB - environment check (scripts/check-env.mjs).
   Usage:
     node scripts/check-env.mjs                 # check the current process env
     node scripts/check-env.mjs --file .env.local
     node scripts/check-env.mjs --site          # only the optional build-sync vars
   Prints PASS / WARN / FAIL per variable NAME only - never a value or any part
   of a secret. Exits 1 when any FAIL is reported. */

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const fileIndex = args.indexOf('--file');
const siteOnly = args.includes('--site');

function parseEnvFile(file) {
  const out = {};
  const text = fs.readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[match[1]] = value;
  }
  return out;
}

let env = process.env;
if (fileIndex >= 0) {
  const file = path.resolve(process.cwd(), args[fileIndex + 1] || '.env.local');
  if (!fs.existsSync(file)) {
    console.error(`[check-env] FAIL: file not found: ${file}`);
    process.exit(1);
  }
  env = parseEnvFile(file);
}

const results = [];
const pass = (name, note = '') => results.push({ level: 'PASS', name, note });
const warn = (name, note) => results.push({ level: 'WARN', name, note });
const fail = (name, note) => results.push({ level: 'FAIL', name, note });

const value = (name) => String(env[name] ?? '').trim();
const present = (name) => value(name).length > 0;

function requireVar(name, check, expectation, { optional = false } = {}) {
  if (!present(name)) {
    (optional ? warn : fail)(name, optional ? 'not set (optional)' : 'missing');
    return false;
  }
  const problem = check(value(name));
  if (problem) {
    fail(name, problem);
    return false;
  }
  pass(name, optional ? 'set' : 'ok');
  return true;
}

function httpsUrl(name, { hosts = null, allowHttpLocalhost = false, suffix = '' } = {}) {
  return (v) => {
    let url;
    try {
      url = new URL(v);
    } catch {
      return 'not a valid URL';
    }
    const localOk = allowHttpLocalhost && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !localOk) return 'must be an https:// URL';
    if (hosts && !hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) {
      return `host must be one of: ${hosts.join(', ')}`;
    }
    if (suffix && !url.pathname.endsWith(suffix)) return `path must end with ${suffix}`;
    return '';
  };
}

/* ----------------------------------------------------------- site build sync */

const syncChecks = () => {
  // Redis read (optional): either fall back to seed or be fully configured.
  if (
    !present('UPSTASH_REDIS_REST_URL') &&
    !present('UPSTASH_REDIS_REST_TOKEN') &&
    !present('UPSTASH_REDIS_REST_READONLY_TOKEN')
  ) {
    warn('UPSTASH_REDIS_REST_*', 'not set - build uses the committed seed content');
  } else {
    requireVar('UPSTASH_REDIS_REST_URL', httpsUrl('UPSTASH_REDIS_REST_URL', { hosts: ['upstash.io'] }));
    const hasToken = present('UPSTASH_REDIS_REST_READONLY_TOKEN') || present('UPSTASH_REDIS_REST_TOKEN');
    if (!hasToken) fail('UPSTASH_REDIS_REST_READONLY_TOKEN', 'missing (set the read-only token)');
    else if (present('UPSTASH_REDIS_REST_READONLY_TOKEN')) {
      pass('UPSTASH_REDIS_REST_READONLY_TOKEN', 'ok');
      if (
        value('UPSTASH_REDIS_REST_READONLY_TOKEN') === value('UPSTASH_REDIS_REST_TOKEN') &&
        present('UPSTASH_REDIS_REST_TOKEN')
      ) {
        warn('UPSTASH_REDIS_REST_READONLY_TOKEN', 'same as the read/write token; create a separate read-only token');
      }
    } else {
      warn('UPSTASH_REDIS_REST_READONLY_TOKEN', 'not set - the build will use the read/write token');
    }
  }

  if (!present('CLOUDINARY_CLOUD_NAME') && !present('CLOUDINARY_API_KEY') && !present('CLOUDINARY_API_SECRET')) {
    warn('CLOUDINARY_*', 'not set - build uses seed media only');
  } else {
    requireVar('CLOUDINARY_CLOUD_NAME', (v) => (/^[a-z0-9-]{2,60}$/i.test(v) ? '' : 'letters, digits and dashes only'));
    requireVar('CLOUDINARY_API_KEY', (v) => (/^\d{6,30}$/.test(v) ? '' : 'should be the numeric API key'));
    requireVar('CLOUDINARY_API_SECRET', (v) => (v.length >= 16 ? '' : 'looks too short'));
  }
};

/* --------------------------------------------------------------- admin / API */

const adminChecks = () => {
  if (value('ADMIN_ENABLED') !== 'true') {
    warn('ADMIN_ENABLED', 'not "true" - every /api/admin/* route will return 404');
  } else {
    pass('ADMIN_ENABLED', 'true');
  }
  requireVar(
    'PUBLIC_ORIGIN',
    httpsUrl('PUBLIC_ORIGIN', { allowHttpLocalhost: true }),
    'https origin, no trailing slash',
  );
  const adminUrl = value('ADMIN_URL') || '/admin/';
  if (!/^\/[A-Za-z0-9/_-]*\/$/.test(adminUrl)) fail('ADMIN_URL', 'should look like /admin/');
  else pass('ADMIN_URL', 'ok');

  requireVar('GITHUB_CLIENT_ID', (v) => (v.length >= 10 ? '' : 'looks too short'));
  requireVar('GITHUB_CLIENT_SECRET', (v) => (v.length >= 20 ? '' : 'looks too short'));
  requireVar('GITHUB_OWNER_ID', (v) =>
    /^[1-9]\d{0,19}$/.test(v) ? '' : 'must be the numeric GitHub user id, not a login name',
  );
  requireVar(
    'GITHUB_REDIRECT_URI',
    httpsUrl('GITHUB_REDIRECT_URI', { allowHttpLocalhost: true, suffix: '/api/admin/callback' }),
    'https URL ending in /api/admin/callback',
  );

  requireVar('UPSTASH_REDIS_REST_URL', httpsUrl('UPSTASH_REDIS_REST_URL', { hosts: ['upstash.io'] }));
  requireVar('UPSTASH_REDIS_REST_TOKEN', (v) => (v.length >= 20 ? '' : 'looks too short'));
  requireVar(
    'UPSTASH_REDIS_REST_READONLY_TOKEN',
    (v) => (v.length >= 20 ? '' : 'looks too short'),
    'read-only token for the build',
    { optional: true },
  );
  if (
    present('UPSTASH_REDIS_REST_READONLY_TOKEN') &&
    value('UPSTASH_REDIS_REST_READONLY_TOKEN') === value('UPSTASH_REDIS_REST_TOKEN')
  ) {
    warn('UPSTASH_REDIS_REST_READONLY_TOKEN', 'same as the read/write token');
  }

  requireVar('CLOUDINARY_CLOUD_NAME', (v) => (/^[a-z0-9-]{2,60}$/i.test(v) ? '' : 'letters, digits and dashes only'));
  requireVar('CLOUDINARY_API_KEY', (v) => (/^\d{6,30}$/.test(v) ? '' : 'should be the numeric API key'));
  requireVar('CLOUDINARY_API_SECRET', (v) => (v.length >= 16 ? '' : 'looks too short'));

  requireVar(
    'VERCEL_DEPLOY_HOOK_URL',
    httpsUrl('VERCEL_DEPLOY_HOOK_URL', { hosts: ['api.vercel.com'] }),
    'https://api.vercel.com/v1/integrations/deploy/...',
    { optional: true },
  );

  // Anything secret-looking behind a VITE_ prefix would ship to the browser.
  const leaked = Object.keys(env).filter(
    (name) => /^VITE_/.test(name) && /SECRET|TOKEN|_KEY|PASSWORD|REDIS|CLOUDINARY|GITHUB/.test(name) && present(name),
  );
  if (leaked.length)
    fail(
      leaked.join(', '),
      'VITE_* values are bundled into public JavaScript - rename without VITE_ and remove it from the project',
    );
  else pass('VITE_* secrets', 'none found');
};

/* --------------------------------------------------------------------- main */

if (siteOnly) syncChecks();
else {
  syncChecks();
  adminChecks();
}

const icon = { PASS: 'PASS', WARN: 'WARN', FAIL: 'FAIL' };
for (const r of results) {
  console.log(`[check-env] ${icon[r.level]} ${r.name}${r.note ? ` - ${r.note}` : ''}`);
}
const failures = results.filter((r) => r.level === 'FAIL').length;
const warnings = results.filter((r) => r.level === 'WARN').length;
console.log(`[check-env] ${failures} failure(s), ${warnings} warning(s)`);
process.exit(failures ? 1 : 0);
