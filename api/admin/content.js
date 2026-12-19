/* GET /api/admin/content - everything the admin UI needs in one response:
   the live published document, the fixed slot registry with metadata, preview
   URLs for every uploaded slot and the upload limits. */

import { defineAdminRoute } from '../../server/admin-route.js';
import { getPublished, seedContent } from '../../server/content-store.js';
import { SLOTS, VIDEO_POSTER_SLOT } from '../../src/config/slots.js';
import { LIMITS } from '../../server/rate-limit.js';
import { draftPreview } from '../../server/cloudinary.js';

const registry = SLOTS.map((slot) => ({
  key: slot.key,
  kind: slot.kind,
  section: slot.section,
  label: slot.label,
  where: slot.where,
  aspectLabel: slot.aspectLabel,
  minWidth: slot.minWidth,
  maxBytes: slot.maxBytes,
  widths: slot.widths,
  renderWidth: slot.renderWidth,
  seedPath: slot.seedPath,
  seedWidth: slot.seedWidth,
  seedHeight: slot.seedHeight,
  posterSlot: VIDEO_POSTER_SLOT[slot.key] ?? null,
}));

/** Preview URLs for every published slot that holds an admin upload. */
function publishedPreviews(published, cloud) {
  const previews = {};
  for (const slot of SLOTS) {
    const preview = draftPreview({ cloud, slot, value: published.slots[slot.key] });
    if (preview) previews[slot.key] = preview;
  }
  return previews;
}

export default defineAdminRoute({
  methods: ['GET'],
  async handler({ redis, cloud }) {
    const published = await getPublished(redis);
    return {
      status: 200,
      body: {
        published,
        seedVersion: seedContent().version,
        registry,
        previews: publishedPreviews(published, cloud),
        limits: {
          editPerMinute: LIMITS.edit.limit,
          signUploadPerMinute: LIMITS.signUpload.limit,
        },
      },
    };
  },
});
