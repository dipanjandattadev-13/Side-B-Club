/* PUT    /api/admin/slots/:key - attach a verified Cloudinary upload to a slot in the draft.
   DELETE /api/admin/slots/:key - reset the slot to its committed seed asset (needs a recent login).

   The browser is never trusted about the asset: the server re-reads it from
   the Cloudinary Admin API and checks folder, tag, resource type, format
   (SVG is never accepted), byte size, minimum width and aspect drift. */

import { defineAdminRoute } from '../../../server/admin-route.js';
import { HttpError } from '../../../server/http.js';
import { SlotUpdateSchema, parseWith } from '../../../shared/schema.js';
import { ALLOWED_FORMATS, MANAGED_CREDIT, SLOT_MAP, aspectDrift } from '../../../src/config/slots.js';
import { cloudinaryFromEnv, draftPreview, fetchAsset } from '../../../server/cloudinary.js';
import {
  appendAudit,
  getDraft,
  getPublished,
  isDirty,
  resetSlotInDraft,
  setSlotInDraft,
} from '../../../server/content-store.js';
import { LIMITS } from '../../../server/rate-limit.js';

/** Largest accepted difference between the upload's aspect ratio and the slot's. */
export const MAX_ASPECT_DRIFT = 0.12;

function slotFromRequest(req) {
  const raw = req.query?.key;
  const key = Array.isArray(raw) ? raw[0] : raw;
  const slot = typeof key === 'string' ? SLOT_MAP[key] : null;
  if (!slot) throw new HttpError(404, 'Unknown media slot', 'unknown_slot');
  return slot;
}

const put = defineAdminRoute({
  methods: ['PUT'],
  mutation: true,
  rateLimit: { ...LIMITS.edit, by: 'session' },
  async handler({ req, redis, session, body, env, deps }) {
    const slot = slotFromRequest(req);
    const parsed = parseWith(SlotUpdateSchema, body);
    if (!parsed.ok) throw new HttpError(400, parsed.errors.join('; '), 'invalid_slot');
    const input = parsed.data;

    if (!input.publicId.startsWith(`${slot.folder}/`)) {
      throw new HttpError(400, 'That upload does not belong to this slot', 'wrong_folder');
    }
    const cloud = deps.cloud || cloudinaryFromEnv(env);
    if (!cloud.configured) throw new HttpError(503, 'Uploads are not configured', 'not_configured');

    let asset;
    try {
      asset = await fetchAsset({ cloud, publicId: input.publicId, resourceType: slot.kind, fetchImpl: deps.fetchImpl });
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
    if (asset.resourceType !== slot.kind)
      throw new HttpError(400, 'Uploaded file type does not match this slot', 'wrong_type');

    // The signed upload tags every asset with slot:<key>; an asset without the
    // tag was not uploaded for this slot (or was swapped in afterwards).
    const expectedTag = `slot:${slot.key}`;
    if (!asset.tags.includes(expectedTag)) throw new HttpError(400, 'Upload is not tagged for this slot', 'wrong_tag');

    const allowedFormats = ALLOWED_FORMATS[slot.kind].split(',');
    const format = asset.format === 'jpeg' ? 'jpg' : asset.format;
    if (format === 'svg' || !allowedFormats.includes(format)) {
      throw new HttpError(
        415,
        `Format "${asset.format || 'unknown'}" is not allowed here (SVG is always rejected)`,
        'bad_format',
      );
    }
    if (!(asset.bytes > 0) || asset.bytes > slot.maxBytes) {
      throw new HttpError(
        413,
        `File is too large for this slot (limit ${Math.round(slot.maxBytes / 1024 / 1024)} MB)`,
        'too_large',
      );
    }
    if (!(asset.width > 0) || !(asset.height > 0))
      throw new HttpError(400, 'Upload has no readable dimensions', 'bad_dimensions');
    if (asset.width < slot.minWidth) {
      throw new HttpError(
        422,
        `Image is ${asset.width}px wide; this slot needs at least ${slot.minWidth}px`,
        'too_narrow',
      );
    }
    const drift = aspectDrift(slot.key, asset.width, asset.height);
    if (drift > MAX_ASPECT_DRIFT) {
      throw new HttpError(
        422,
        `Aspect ratio is too different from the ${slot.aspectLabel} this slot expects`,
        'bad_aspect',
      );
    }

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
    const draft = await setSlotInDraft(redis, slot.key, entry);
    const published = await getPublished(redis);
    await appendAudit(redis, {
      action: 'slot.update',
      by: session.login,
      slot: slot.key,
      format,
      bytes: asset.bytes,
      width: asset.width,
      height: asset.height,
    });
    return {
      status: 200,
      body: {
        draft: await getDraft(redis),
        dirty: isDirty(draft, published),
        slot: entry,
        preview: draftPreview({ cloud, slot, value: entry }),
      },
    };
  },
});

const del = defineAdminRoute({
  methods: ['DELETE'],
  mutation: true,
  recentLogin: true,
  rateLimit: { ...LIMITS.edit, by: 'session' },
  async handler({ req, redis, session }) {
    const slot = slotFromRequest(req);
    const draft = await resetSlotInDraft(redis, slot.key);
    const published = await getPublished(redis);
    await appendAudit(redis, { action: 'slot.reset', by: session.login, slot: slot.key });
    return {
      status: 200,
      body: { draft, dirty: isDirty(draft, published), slot: draft.slots[slot.key], preview: null },
    };
  },
});

export default async function handler(req, res, deps) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'DELETE') return del(req, res, deps);
  return put(req, res, deps);
}
