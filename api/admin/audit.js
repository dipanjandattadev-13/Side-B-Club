/* GET /api/admin/audit - the newest 200 audit entries (who did what, when). */

import { defineAdminRoute } from '../../server/admin-route.js';
import { getAudit } from '../../server/content-store.js';

export default defineAdminRoute({
  methods: ['GET'],
  async handler({ redis }) {
    const audit = await getAudit(redis);
    return { status: 200, body: { audit } };
  },
});
