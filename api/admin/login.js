/* GET /api/admin/login - start the GitHub OAuth flow (public, rate limited by IP). */

import { defineAdminRoute } from '../../server/admin-route.js';
import { authConfig, createGithubClient, newState } from '../../server/auth.js';
import { STATE_COOKIE, STATE_MAX_AGE_SEC, serializeCookie } from '../../server/session.js';
import { LIMITS } from '../../server/rate-limit.js';
import { HttpError } from '../../server/http.js';

export default defineAdminRoute({
  methods: ['GET'],
  public: true,
  rateLimit: { ...LIMITS.login, by: 'ip' },
  async handler({ env, deps }) {
    const config = authConfig(env);
    if (!config.configured) throw new HttpError(503, 'GitHub sign-in is not configured', 'not_configured');
    const state = newState(deps.random);
    const url = createGithubClient(config).createAuthorizationURL(state, ['read:user']);
    return {
      redirect: url.toString(),
      headers: { 'Set-Cookie': serializeCookie(STATE_COOKIE, state, { maxAge: STATE_MAX_AGE_SEC }) },
    };
  },
});
