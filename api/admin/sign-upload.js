/* POST /api/admin/sign-upload - server-signed direct Cloudinary upload.
   The browser only ever receives the signature and the server-chosen folder,
   public id, formats and tags; the API secret stays on the server. */

import { defineAdminRoute } from '../../server/admin-route.js';
import { HttpError } from '../../server/http.js';
import { SignUploadSchema, parseWith } from '../../shared/schema.js';
import { ALLOWED_MIME, MANAGED_CREDIT, SLOT_MAP } from '../../src/config/slots.js';
import { cloudinaryFromEnv, newPublicId, signedUpload } from '../../server/cloudinary.js';
import { LIMITS } from '../../server/rate-limit.js';
import { appendAudit } from '../../server/content-store.js';

export default defineAdminRoute({
  methods: ['POST'],
  mutation: true,
  rateLimit: { ...LIMITS.signUpload, by: 'session' },
  async handler({ redis, session, body, env, deps, now }) {
    const parsed = parseWith(SignUploadSchema, body);
    if (!parsed.ok) throw new HttpError(400, parsed.errors.join('; '), 'invalid_upload_request');
    const { slot: key, mime } = parsed.data;
    const slot = SLOT_MAP[key];
    if (!slot) throw new HttpError(404, 'Unknown media slot', 'unknown_slot');
    if (/svg/i.test(mime) || !ALLOWED_MIME[slot.kind].includes(mime)) {
      throw new HttpError(415, `Files of type "${mime}" are not allowed for this slot`, 'bad_type');
    }
    const cloud = deps.cloud || cloudinaryFromEnv(env);
    if (!cloud.configured) throw new HttpError(503, 'Uploads are not configured', 'not_configured');

    const publicId = newPublicId(slot, deps.random);
    const timestamp = Math.floor(now / 1000);
    const signed = signedUpload({ cloud, slot, mime, timestamp, publicId });
    await appendAudit(redis, { action: 'upload.sign', by: session.login, slot: key, mime }, now);
    return {
      status: 200,
      body: {
        upload: signed,
        slot: key,
        publicId,
        credit: MANAGED_CREDIT,
        maxBytes: slot.maxBytes,
        minWidth: slot.minWidth,
        aspectLabel: slot.aspectLabel,
        expiresAt: new Date((timestamp + 600) * 1000).toISOString(),
      },
    };
  },
});
