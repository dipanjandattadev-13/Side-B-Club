/* SIDE B CLUB - permanent cleanup of replaced Cloudinary uploads
   (server/media-cleanup.js).

   The CMS keeps exactly one uploaded file per slot: whatever the published
   document references. When an upload replaces a slot, the previous file is
   destroyed in Cloudinary (all derived renditions + cached CDN copies with
   invalidate=true). The same cleanup:

     - retries any deletes that failed earlier (sbc:media.pending);
     - sweeps the app's own Cloudinary folder for leftovers that are no longer
       referenced (assets older than SWEEP_MIN_AGE_MS only, so an upload that
       is currently in flight is never touched).

   Deletion is best-effort and never fails the upload that already succeeded:
   failed ids stay queued for the next attempt and the counts go to the audit
   log. */

import { SLOT_KEYS } from '../src/config/slots.js';
import { destroyAsset, listAssets } from './cloudinary.js';
import { appendAudit, getPublished } from './content-store.js';

/** Redis key: JSON array of { publicId, resourceType } deletes still to retry. */
export const MEDIA_PENDING_KEY = 'sbc:media.pending';

/** Folder that all slot uploads live in (see FOLDER in src/config/slots.js). */
export const SLOT_FOLDER = 'side-b-club/slots';

/** Folder leftovers younger than this are left alone (in-flight uploads). */
export const SWEEP_MIN_AGE_MS = 60 * 60 * 1000;

/** Every managed upload referenced by one content document. */
export function managedEntries(content) {
  const entries = [];
  for (const key of SLOT_KEYS) {
    const value = content?.slots?.[key];
    if (value?.publicId) {
      entries.push({
        publicId: value.publicId,
        resourceType: value.resourceType === 'video' ? 'video' : 'image',
        slot: key,
      });
    }
  }
  return entries;
}

function normaliseEntry(value) {
  if (!value || typeof value !== 'object' || typeof value.publicId !== 'string' || !value.publicId) return null;
  return {
    publicId: value.publicId,
    resourceType: value.resourceType === 'video' ? 'video' : 'image',
  };
}

/**
 * Permanently delete uploads that the published document no longer uses.
 * Never throws: returns which ids were deleted and which failed.
 * @param {{
 *   redis: any,
 *   cloud: ReturnType<import('./cloudinary.js').cloudinaryFromEnv>,
 *   fetchImpl?: typeof fetch,
 *   candidates?: Array<{ publicId: string, resourceType?: string }>,
 *   by?: string,
 *   now?: number
 * }} input
 * @returns {Promise<{ deleted: string[], failed: string[] }>}
 */
export async function cleanupRemovedUploads({
  redis,
  cloud,
  fetchImpl = fetch,
  candidates = [],
  by = 'system',
  now = Date.now(),
}) {
  const result = { deleted: [], failed: [] };
  if (!cloud?.configured) return result;

  try {
    const [published, pendingRaw] = await Promise.all([getPublished(redis), redis.getJson(MEDIA_PENDING_KEY)]);
    const pending = (Array.isArray(pendingRaw) ? pendingRaw : []).map(normaliseEntry).filter(Boolean);
    const keep = new Set(managedEntries(published).map((entry) => entry.publicId));
    const orphans = new Map();
    const consider = (entry) => {
      if (!entry?.publicId || keep.has(entry.publicId) || orphans.has(entry.publicId)) return;
      const normalised = normaliseEntry(entry);
      if (normalised) orphans.set(normalised.publicId, normalised);
    };
    for (const entry of candidates) consider(entry);
    for (const entry of pending) consider(entry);

    // Sweep leftovers in our folder (old drafts, previous versions, failed
    // uploads) once they are old enough not to be an upload in progress.
    for (const resourceType of ['image', 'video']) {
      try {
        const assets = await listAssets({ cloud, resourceType, prefix: `${SLOT_FOLDER}/`, fetchImpl });
        for (const asset of assets) {
          const createdAt = Date.parse(asset.createdAt);
          const oldEnough = Number.isNaN(createdAt) || now - createdAt > SWEEP_MIN_AGE_MS;
          if (oldEnough) consider({ publicId: asset.publicId, resourceType });
        }
      } catch (error) {
        console.error(`[media-cleanup] could not list ${resourceType} assets: ${error?.message || error}`);
      }
    }

    if (!orphans.size) {
      if (pending.length) await redis.setJson(MEDIA_PENDING_KEY, []);
      return result;
    }

    for (const entry of orphans.values()) {
      try {
        await destroyAsset({ cloud, publicId: entry.publicId, resourceType: entry.resourceType, fetchImpl });
        result.deleted.push(entry.publicId);
      } catch (error) {
        console.error(`[media-cleanup] could not delete ${entry.publicId}: ${error?.message || error}`);
        result.failed.push(entry.publicId);
      }
    }

    const failedSet = new Set(result.failed);
    const nextPending = [...orphans.values()].filter((entry) => failedSet.has(entry.publicId));
    if (nextPending.length || pending.length) await redis.setJson(MEDIA_PENDING_KEY, nextPending);

    if (result.deleted.length || result.failed.length) {
      await appendAudit(redis, {
        action: 'media.delete',
        by,
        deleted: result.deleted.length,
        failed: result.failed.length,
      });
    }
  } catch (error) {
    console.error('[media-cleanup] cleanup skipped:', error?.message || error);
  }
  return result;
}

/** Remove the legacy draft/revision keys left over from the old CMS workflow. */
export async function clearLegacyCmsKeys(redis) {
  for (const key of ['sbc:draft', 'sbc:revisions']) {
    try {
      await redis.command('DEL', key);
    } catch {
      // Failing to remove an unused key never matters.
    }
  }
}
