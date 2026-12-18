/* GET /api/admin/revisions - the newest 20 published snapshots (full content for restore/preview). */

import { defineAdminRoute } from '../../server/admin-route.js';
import { getRevisions } from '../../server/content-store.js';

export default defineAdminRoute({
  methods: ['GET'],
  async handler({ redis }) {
    const revisions = await getRevisions(redis);
    return { status: 200, body: { revisions } };
  },
});
