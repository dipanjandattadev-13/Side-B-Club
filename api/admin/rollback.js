/* POST /api/admin/rollback - restore an earlier revision as a new version.
   Needs a login from the last 10 minutes and shares the publish rate limit. */

import { defineAdminRoute } from '../../server/admin-route.js';
import { HttpError } from '../../server/http.js';
import { RollbackSchema, parseWith } from '../../shared/schema.js';
import { restoreRevision, triggerDeployHook } from '../../server/content-store.js';
import { LIMITS } from '../../server/rate-limit.js';

export default defineAdminRoute({
  methods: ['POST'],
  mutation: true,
  recentLogin: true,
  rateLimit: { ...LIMITS.publish, by: 'session' },
  async handler({ redis, session, body, env, deps, now }) {
    const parsed = parseWith(RollbackSchema, body);
    if (!parsed.ok) throw new HttpError(400, parsed.errors.join('; '), 'invalid_rollback');
    let restored;
    try {
      restored = await restoreRevision(redis, parsed.data.revision, { by: session.login, now });
    } catch (error) {
      throw new HttpError(422, error.message || 'Revision could not be restored', 'rollback_failed');
    }
    if (!restored) throw new HttpError(404, 'Revision not found', 'unknown_revision');
    const deploy = await triggerDeployHook(env, deps.fetchImpl);
    return { status: 200, body: { version: restored.version, published: restored, dirty: false, deploy } };
  },
});
