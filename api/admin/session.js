/* GET  /api/admin/session - who is signed in, CSRF token and recent-login state.
   POST /api/admin/session - destroy the session and clear the cookie (logout).
   Both methods share one Vercel Function to stay within the Hobby plan's
   12-function limit. Logout is a mutation: it checks the Origin and the
   per-session CSRF token before destroying anything. */

import { defineAdminRoute, requireCsrf } from '../../server/admin-route.js';
import { SESSION_COOKIE, SESSION_MAX_MS, clearCookie, destroySession, isRecentLogin } from '../../server/session.js';
import { appendAudit } from '../../server/content-store.js';

export default defineAdminRoute({
  methods: ['GET', 'POST'],
  async handler({ req, session, redis, env, now }) {
    if (String(req.method || 'GET').toUpperCase() === 'POST') {
      requireCsrf(req, session, env);
      await destroySession(redis, session.id);
      await appendAudit(redis, { action: 'logout', by: session.login });
      return { status: 200, body: { ok: true }, headers: { 'Set-Cookie': clearCookie(SESSION_COOKIE) } };
    }
    return {
      status: 200,
      body: {
        login: session.login,
        userId: session.userId,
        csrf: session.csrf,
        recentLogin: isRecentLogin(session, now),
        loginAt: new Date(session.loginAt).toISOString(),
        expiresAt: new Date(session.loginAt + SESSION_MAX_MS).toISOString(),
      },
    };
  },
});
