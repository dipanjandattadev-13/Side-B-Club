/* GET /api/admin/content - everything the admin UI needs in one response:
   published + draft documents, revision/audit summaries, slot registry
   metadata, draft preview URLs and the publish rate limit. */

import { defineAdminRoute } from '../../server/admin-route.js';
import { getContentState, seedContent } from '../../server/content-store.js';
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

/** Preview URLs for every draft slot that currently holds an admin upload. */
function draftPreviews(draft, cloud) {
  const previews = {};
  for (const slot of SLOTS) {
    const preview = draftPreview({ cloud, slot, value: draft.slots[slot.key] });
    if (preview) previews[slot.key] = preview;
  }
  return previews;
}

export default defineAdminRoute({
  methods: ['GET'],
  async handler({ redis, cloud }) {
    const state = await getContentState(redis);
    return {
      status: 200,
      body: {
        ...state,
        seedVersion: seedContent().version,
        registry,
        previews: draftPreviews(state.draft, cloud),
        limits: {
          publishPerHour: LIMITS.publish.limit,
          editPerMinute: LIMITS.edit.limit,
          signUploadPerMinute: LIMITS.signUpload.limit,
        },
      },
    };
  },
});
