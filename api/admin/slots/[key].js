/* PUT /api/admin/slots/:key - attach a verified Cloudinary upload to a fixed
   media slot. The change is live immediately (the site reads the published
   document from /api/public), and the upload it replaced is permanently
   deleted from Cloudinary.

   The browser is never trusted about the asset: the server re-reads it from
   the Cloudinary Admin API and checks folder, tag, resource type, format
   (SVG is never accepted) and byte size. Any image size or aspect ratio is
   accepted; the site crops media to fit each frame. Slots cannot be added or
   removed - the registry in src/config/slots.js is fixed. */

import { defineAdminRoute } from '../../../server/admin-route.js';
import { HttpError } from '../../../server/http.js';
import { SlotUpdateSchema, parseWith } from '../../../shared/schema.js';
import { ALLOWED_FORMATS, MANAGED_CREDIT, SLOT_MAP } from '../../../src/config/slots.js';
import { cloudinaryFromEnv, destroyAsset, draftPreview, fetchAsset } from '../../../server/cloudinary.js';
import { appendAudit, getPublished, setSlotPublished } from '../../../server/content-store.js';
import { cleanupRemovedUploads, clearLegacyCmsKeys } from '../../../server/media-cleanup.js';
import { LIMITS } from '../../../server/rate-limit.js';

function slotFromRequest(req) {
  const raw = req.query?.key;
  const key = Array.isArray(raw) ? raw[0] : raw;
  const slot = typeof key === 'string' ? SLOT_MAP[key] : null;
  if (!slot) throw new HttpError(404, 'Unknown media slot', 'unknown_slot');
  return slot;
}

export default defineAdminRoute({
  methods: ['PUT'],
  mutation: true,
  rateLimit: { ...LIMITS.edit, by: 'session' },
  async handler({ req, redis, session, body, env, deps, cloud, fetchImpl, now }) {
    const slot = slotFromRequest(req);
    const parsed = parseWith(SlotUpdateSchema, body);
    if (!parsed.ok) throw new HttpError(400, parsed.errors.join('; '), 'invalid_slot');
    const input = parsed.data;

    if (!input.publicId.startsWith(`${slot.folder}/`)) {
      throw new HttpError(400, 'That upload does not belong to this slot', 'wrong_folder');
    }
    const delivery = cloud || cloudinaryFromEnv(env);
    if (!delivery.configured) throw new HttpError(503, 'Uploads are not configured', 'not_configured');

    let asset;
    try {
      asset = await fetchAsset({
        cloud: delivery,
        publicId: input.publicId,
        resourceType: slot.kind,
        fetchImpl: deps.fetchImpl,
      });
    } catch {
      throw new HttpError(502, 'Could not verify the upload with Cloudinary', 'verify_failed');
    }

    if (asset.publicId !== input.publicId) throw new HttpError(400, 'Uploaded asset id mismatch', 'verify_failed');
    // The public id returned by Cloudinary must sit inside this slot's folder.
    // Folder fields: fixed folder mode reports "folder", dynamic folder mode
    // (new accounts) reports "asset_folder" only - when neither is returned
    // the public id path is the proof.
    const storedFolders = [asset.folder, asset.assetFolder].filter(Boolean);
    const inSlotFolder =
      asset.publicId.startsWith(`${slot.folder}/`) &&
      (storedFolders.length === 0 || storedFolders.includes(slot.folder));
    if (!inSlotFolder) {
      throw new HttpError(400, 'That upload does not belong to this slot', 'wrong_folder');
    }

    // The signed upload tags every asset with slot:<key>; an asset without the
    // tag was not uploaded for this slot (or was swapped in afterwards).
    const expectedTag = `slot:${slot.key}`;
    // A rejected upload that is provably ours (slot folder + slot tag) is
    // deleted straight away so it never lingers in Cloudinary as junk.
    const ownedBySlot = asset.publicId === input.publicId && inSlotFolder && asset.tags.includes(expectedTag);
    const reject = async (status, message, code) => {
      if (ownedBySlot) {
        try {
          await destroyAsset({
            cloud: delivery,
            publicId: asset.publicId,
            resourceType: asset.resourceType === 'video' ? 'video' : 'image',
            fetchImpl,
          });
        } catch (error) {
          console.error(`[admin api] could not delete rejected upload ${asset.publicId}: ${error?.message || error}`);
        }
      }
      throw new HttpError(status, message, code);
    };

    if (asset.resourceType !== slot.kind)
      await reject(400, 'Uploaded file type does not match this slot', 'wrong_type');
    if (!asset.tags.includes(expectedTag)) throw new HttpError(400, 'Upload is not tagged for this slot', 'wrong_tag');

    const allowedFormats = ALLOWED_FORMATS[slot.kind].split(',');
    const format = asset.format === 'jpeg' ? 'jpg' : asset.format;
    if (format === 'svg' || !allowedFormats.includes(format)) {
      await reject(
        415,
        `Format "${asset.format || 'unknown'}" is not allowed here (SVG is always rejected)`,
        'bad_format',
      );
    }
    if (!(asset.bytes > 0) || asset.bytes > slot.maxBytes) {
      await reject(
        413,
        `File is too large for this slot (limit ${Math.round(slot.maxBytes / 1024 / 1024)} MB)`,
        'too_large',
      );
    }
    if (!(asset.width > 0) || !(asset.height > 0))
      await reject(400, 'Upload has no readable dimensions', 'bad_dimensions');

    const before = await getPublished(redis);
    const previous = before.slots[slot.key];
    const entry = {
      publicId: asset.publicId,
      version: Math.max(1, asset.version),
      resourceType: slot.kind,
      format,
      bytes: asset.bytes,
      width: asset.width,
      height: asset.height,
      credit: input.credit?.trim() || MANAGED_CREDIT,
    };
    const published = await setSlotPublished(redis, slot.key, entry, { now });
    await appendAudit(redis, {
      action: 'slot.update',
      by: session.login,
      slot: slot.key,
      format,
      bytes: asset.bytes,
      width: asset.width,
      height: asset.height,
      version: published.version,
    });

    // The upload this one replaces is permanently deleted from Cloudinary, and
    // any leftovers from the old draft/revision workflow are swept too.
    const candidates = previous?.publicId && previous.publicId !== entry.publicId ? [previous] : [];
    const cleanup = await cleanupRemovedUploads({
      redis,
      cloud: delivery,
      fetchImpl,
      candidates,
      by: session.login,
      now,
    });
    await clearLegacyCmsKeys(redis);

    return {
      status: 200,
      body: {
        content: published,
        slot: entry,
        preview: draftPreview({ cloud: delivery, slot, value: entry }),
        deleted: cleanup.deleted.length,
      },
    };
  },
});
