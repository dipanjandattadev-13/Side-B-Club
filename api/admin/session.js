/* GET /api/admin/session - who is signed in, CSRF token and recent-login state. */

import { defineAdminRoute } from '../../server/admin-route.js';
import { SESSION_MAX_MS, isRecentLogin } from '../../server/session.js';

export default defineAdminRoute({
  methods: ['GET'],
  async handler({ session, now }) {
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
