/* POST /api/admin/logout - destroy the session and clear the cookie. */

import { defineAdminRoute } from '../../server/admin-route.js';
import { SESSION_COOKIE, clearCookie, destroySession } from '../../server/session.js';
import { appendAudit } from '../../server/content-store.js';

export default defineAdminRoute({
  methods: ['POST'],
  mutation: true,
  async handler({ redis, session, env }) {
    // readJsonBody() runs for every non-DELETE mutation; logout sends "{}".
    void env;
    await destroySession(redis, session.id);
    await appendAudit(redis, { action: 'logout', by: session.login });
    return { status: 200, body: { ok: true }, headers: { 'Set-Cookie': clearCookie(SESSION_COOKIE) } };
  },
});
