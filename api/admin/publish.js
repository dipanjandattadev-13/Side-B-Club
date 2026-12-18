/* POST /api/admin/publish - publish the draft as the next version.
   Needs a login from the last 10 minutes; limited to 6 publishes per hour.
   Triggers the Vercel deploy hook after the content is safely stored. */

import { defineAdminRoute } from '../../server/admin-route.js';
import { HttpError } from '../../server/http.js';
import { z, parseWith } from '../../shared/schema.js';
import { publishDraft, triggerDeployHook } from '../../server/content-store.js';
import { LIMITS } from '../../server/rate-limit.js';

const PublishSchema = z.object({ note: z.string().trim().max(200).optional() }).strict();

export default defineAdminRoute({
  methods: ['POST'],
  mutation: true,
  recentLogin: true,
  rateLimit: { ...LIMITS.publish, by: 'session' },
  async handler({ redis, session, body, env, deps, now }) {
    const parsed = parseWith(PublishSchema, body ?? {});
    if (!parsed.ok) throw new HttpError(400, parsed.errors.join('; '), 'invalid_publish');
    let published;
    try {
      published = await publishDraft(redis, { by: session.login, note: parsed.data.note || '', now });
    } catch (error) {
      throw new HttpError(422, error.message || 'Draft could not be published', 'publish_failed');
    }
    const deploy = await triggerDeployHook(env, deps.fetchImpl);
    return {
      status: 200,
      body: { version: published.version, published, dirty: false, deploy },
    };
  },
});
