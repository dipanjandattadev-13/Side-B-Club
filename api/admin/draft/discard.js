/* POST /api/admin/draft/discard - throw away unpublished edits (draft = published). */

import { defineAdminRoute } from '../../../server/admin-route.js';
import { HttpError } from '../../../server/http.js';
import { z, parseWith } from '../../../shared/schema.js';
import { appendAudit, getPublished, saveDraft } from '../../../server/content-store.js';
import { LIMITS } from '../../../server/rate-limit.js';

const DiscardSchema = z.object({}).strict();

export default defineAdminRoute({
  methods: ['POST'],
  mutation: true,
  rateLimit: { ...LIMITS.edit, by: 'session' },
  async handler({ redis, session, body }) {
    if (body !== null) {
      const parsed = parseWith(DiscardSchema, body);
      if (!parsed.ok) throw new HttpError(400, parsed.errors.join('; '), 'invalid_request');
    }
    const published = await getPublished(redis);
    const draft = await saveDraft(redis, published);
    await appendAudit(redis, { action: 'draft.discard', by: session.login });
    return { status: 200, body: { draft, dirty: false } };
  },
});
