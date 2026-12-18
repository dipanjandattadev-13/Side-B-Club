/* SIDE B CLUB - GitHub OAuth for the admin (server/auth.js).
   Uses GitHub's OAuth App web flow. The authorization redirect is a plain GET
   URL; the code exchange is delegated to Octokit's supported
   @octokit/auth-oauth-app package. Only the single numeric GitHub account in
   GITHUB_OWNER_ID may sign in; everyone else is rejected after the token
   exchange (their token is never stored, and no GitHub token is ever used as
   the admin session). */

import { createOAuthAppAuth } from '@octokit/auth-oauth-app';
import { randomBytes } from 'node:crypto';
import { getHeader } from './http.js';

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';

/** True when GITHUB_OWNER_ID is a plain numeric GitHub user id. */
export function isNumericOwnerId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value.trim());
}

/** Public origin of this deployment (no trailing slash). */
export function publicOrigin(req, env) {
  const configured = String(env.PUBLIC_ORIGIN || '')
    .trim()
    .replace(/\/+$/, '');
  if (/^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(configured)) return configured;
  const host = (getHeader(req, 'x-forwarded-host') || getHeader(req, 'host') || '').split(',')[0].trim();
  const proto = (getHeader(req, 'x-forwarded-proto') || 'https').split(',')[0].trim();
  if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return '';
  return `${proto === 'http' ? 'http' : 'https'}://${host}`;
}

/**
 * Resolve OAuth settings from the environment.
 * @param {Record<string, string | undefined>} env
 */
export function authConfig(env) {
  const clientId = String(env.GITHUB_CLIENT_ID || '').trim();
  const clientSecret = String(env.GITHUB_CLIENT_SECRET || '').trim();
  const ownerId = String(env.GITHUB_OWNER_ID || '').trim();
  const redirectUri = String(env.GITHUB_REDIRECT_URI || '').trim();
  return {
    clientId,
    clientSecret,
    ownerId,
    redirectUri,
    configured: Boolean(clientId && clientSecret && isNumericOwnerId(ownerId) && /^https:\/\//.test(redirectUri)),
  };
}

/**
 * Build the GitHub OAuth client for one configuration.
 * - createAuthorizationURL(): the web-flow authorize URL (with our state).
 * - validateAuthorizationCode(): exchanges the code for a user access token
 *   via @octokit/auth-oauth-app. The client secret stays server-side.
 */
export function createGithubClient(config) {
  const auth = createOAuthAppAuth({
    clientType: 'oauth-app',
    clientId: config.clientId,
    clientSecret: config.clientSecret,
  });
  return {
    createAuthorizationURL(state, scopes = ['read:user']) {
      const url = new URL(AUTHORIZE_URL);
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('redirect_uri', config.redirectUri);
      url.searchParams.set('scope', scopes.join(' '));
      url.searchParams.set('state', state);
      url.searchParams.set('allow_signup', 'false');
      return url;
    },
    async validateAuthorizationCode(code, state) {
      const userAuthentication = await auth({
        type: 'oauth-user',
        code,
        redirectUrl: config.redirectUri,
        ...(state ? { state } : {}),
      });
      return { accessToken: () => userAuthentication.token };
    },
  };
}

export function newState(random = randomBytes) {
  return random(24).toString('base64url');
}

/**
 * Fetch the authenticated GitHub user for an access token.
 * @param {string} accessToken
 * @param {typeof fetch} [fetchImpl]
 */
export async function fetchGithubUser(accessToken, fetchImpl = fetch) {
  const response = await fetchImpl('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'side-b-club-admin',
    },
  });
  if (!response.ok) throw new Error(`GitHub user lookup returned HTTP ${response.status}`);
  const user = await response.json();
  if (!user || typeof user !== 'object' || user.id === undefined)
    throw new Error('GitHub returned an unexpected user payload');
  return { id: String(user.id), login: String(user.login || '') };
}
