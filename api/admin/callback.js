/* GET /api/admin/callback - GitHub OAuth redirect target (public).
   Verifies the state cookie, exchanges the code for a user token through
   @octokit/auth-oauth-app, loads the GitHub user and only accepts the single
   numeric GITHUB_OWNER_ID. Failures redirect back to the admin page with a
   short error code and never set a session. */

import { defineAdminRoute } from '../../server/admin-route.js';
import { authConfig, createGithubClient, fetchGithubUser, isNumericOwnerId } from '../../server/auth.js';
import {
  SESSION_COOKIE,
  STATE_COOKIE,
  SESSION_MAX_AGE_SEC,
  clearCookie,
  createSession,
  parseCookies,
  safeEqual,
  serializeCookie,
} from '../../server/session.js';
import { appendAudit } from '../../server/content-store.js';

function adminUrl(env, query) {
  const base = String(env.ADMIN_URL || '/admin/').replace(/\/?$/, '/');
  return `${base}${query ? `?${query}` : ''}`;
}

export default defineAdminRoute({
  methods: ['GET'],
  public: true,
  async handler({ req, env, redis, deps }) {
    const failed = (code) => ({
      redirect: adminUrl(env, `error=${code}`),
      headers: { 'Set-Cookie': clearCookie(STATE_COOKIE) },
    });
    const query = req.query || {};
    const config = authConfig(env);
    if (!config.configured || !isNumericOwnerId(config.ownerId)) return failed('config');
    if (query.error) return failed('denied');

    const cookies = parseCookies(req);
    const state = typeof query.state === 'string' ? query.state : '';
    const code = typeof query.code === 'string' ? query.code : '';
    if (!state || !code || !safeEqual(state, cookies[STATE_COOKIE])) return failed('state');

    let accessToken;
    try {
      const tokens = await createGithubClient(config).validateAuthorizationCode(code, state);
      accessToken = tokens.accessToken();
    } catch {
      return failed('exchange');
    }
    if (!accessToken) return failed('exchange');

    let user;
    try {
      user = await fetchGithubUser(accessToken, deps.fetchImpl);
    } catch {
      return failed('github');
    }
    // Only the single numeric owner id may sign in. Never store a stranger's token.
    if (!/^[1-9]\d{0,19}$/.test(user.id) || !safeEqual(user.id, config.ownerId)) {
      await appendAudit(redis, { action: 'login.denied', by: user.login || 'unknown', userId: user.id });
      return failed('forbidden');
    }

    const session = await createSession(redis, user, deps.now ?? Date.now(), deps.random);
    await appendAudit(redis, { action: 'login', by: session.login, userId: session.userId });
    return {
      redirect: adminUrl(env, ''),
      headers: {
        'Set-Cookie': [
          serializeCookie(SESSION_COOKIE, session.id, { maxAge: SESSION_MAX_AGE_SEC }),
          clearCookie(STATE_COOKIE),
        ],
      },
    };
  },
});
