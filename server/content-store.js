/* SIDE B CLUB - published / draft content store (server/content-store.js).
   Redis layout:
     sbc:published  the live content document (read by the build sync)
     sbc:draft      edits not published yet
     sbc:revisions  JSON array, newest first, max 20 snapshots
     sbc:audit      JSON array, newest first, max 200 small audit entries

   Every document is normalised against content/content.seed.json, the slot
   registry and the content schema before it is stored or returned, so a stale
   or hand-edited Redis value can never inject unknown products or slots. */

import seedJson from '../content/content.seed.json' with { type: 'json' };
import { ContentSchema, SlotEntrySchema, parseWith } from '../shared/schema.js';
import { SLOT_KEYS, SLOT_MAP } from '../src/config/slots.js';
import { PRODUCT_IDS } from '../src/data/catalogue.js';
import { isHttpsUrl } from '../shared/url.js';

export const PUBLISHED_KEY = 'sbc:published';
export const DRAFT_KEY = 'sbc:draft';
export const REVISIONS_KEY = 'sbc:revisions';
export const AUDIT_KEY = 'sbc:audit';
export const MAX_REVISIONS = 20;
export const MAX_AUDIT = 200;

/** The committed seed content, validated once. */
export function seedContent() {
  const result = parseWith(ContentSchema, seedJson);
  if (!result.ok) throw new Error(`content.seed.json is invalid: ${result.errors.join('; ')}`);
  return result.data;
}

/**
 * Coerce any candidate document into a complete, schema-valid content
 * document: only the 13 catalogue product ids (in order) and only registry
 * slot keys survive; anything missing or invalid falls back to the seed.
 * @param {unknown} candidate
 * @param {ReturnType<typeof seedContent>} [seed]
 * @returns {ReturnType<typeof seedContent> | null} null when candidate is not an object
 */
export function normaliseContent(candidate, seed = seedContent()) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
  const source = /** @type {Record<string, any>} */ (candidate);
  const seedProducts = new Map(seed.products.map((product) => [product.id, product]));
  const publishedProducts = new Map(
    (Array.isArray(source.products) ? source.products : [])
      .filter((item) => item && typeof item === 'object' && typeof item.id === 'string')
      .map((item) => [item.id, item]),
  );
  const products = PRODUCT_IDS.map((id) => {
    const fallback = seedProducts.get(id);
    const next = publishedProducts.get(id);
    if (!next) return { ...fallback };
    const name = typeof next.name === 'string' ? next.name.trim().slice(0, 40) : '';
    const price = Number(next.price);
    const priceOk =
      Number.isFinite(price) && price >= 0 && price <= 9999 && Math.abs(price * 100 - Math.round(price * 100)) < 1e-6;
    return {
      id,
      name: name || fallback.name,
      price: priceOk ? Math.round(price * 100) / 100 : fallback.price,
    };
  });

  const sourceSlots = source.slots && typeof source.slots === 'object' ? source.slots : {};
  const slots = {};
  for (const key of SLOT_KEYS) {
    const fallback = seed.slots[key];
    const next = sourceSlots[key];
    const parsed = next ? SlotEntrySchema.safeParse(next) : null;
    if (!parsed?.success) {
      slots[key] = { ...fallback };
      continue;
    }
    const value = parsed.data;
    const slot = SLOT_MAP[key];
    const formatOk =
      slot.kind === 'video'
        ? ['mp4', 'webm'].includes(value.format)
        : ['jpg', 'jpeg', 'png', 'webp', 'avif'].includes(value.format);
    const publicIdOk =
      value.publicId === null || (typeof value.publicId === 'string' && value.publicId.startsWith(`${slot.folder}/`));
    if (value.resourceType !== slot.kind || !formatOk || !publicIdOk) {
      slots[key] = { ...fallback };
      continue;
    }
    if (value.publicId === null) {
      slots[key] = { ...fallback };
      continue;
    }
    if (value.bytes > slot.maxBytes) {
      slots[key] = { ...fallback };
      continue;
    }
    slots[key] = {
      publicId: value.publicId,
      version: Math.max(1, value.version),
      resourceType: value.resourceType,
      format: value.format,
      bytes: value.bytes,
      width: value.width,
      height: value.height,
      credit: value.credit || 'Owner-supplied / AI-generated media (admin-managed)',
    };
  }

  const version = Number.isInteger(source.version) && source.version >= 1 ? source.version : seed.version;
  const updatedAt =
    typeof source.updatedAt === 'string' && !Number.isNaN(Date.parse(source.updatedAt))
      ? source.updatedAt
      : seed.updatedAt;
  return { version, updatedAt, products, slots };
}

/** Validate a complete document strictly (used before publishing). */
export function validateContent(document) {
  return parseWith(ContentSchema, document);
}

export async function getPublished(redis) {
  const raw = await redis.getJson(PUBLISHED_KEY);
  return normaliseContent(raw) ?? seedContent();
}

export async function getDraft(redis) {
  const raw = await redis.getJson(DRAFT_KEY);
  if (raw) return normaliseContent(raw) ?? (await getPublished(redis));
  return getPublished(redis);
}

/** True when the draft differs from the published document. */
export function isDirty(draft, published) {
  return (
    JSON.stringify({ p: draft.products, s: draft.slots }) !==
    JSON.stringify({ p: published.products, s: published.slots })
  );
}

export async function saveDraft(redis, draft) {
  const normalised = normaliseContent(draft);
  if (!normalised) throw new Error('Refusing to store an invalid draft');
  const result = validateContent({ ...normalised, updatedAt: new Date().toISOString() });
  if (!result.ok) throw new Error(`Draft failed validation: ${result.errors.join('; ')}`);
  await redis.setJson(DRAFT_KEY, result.data);
  return result.data;
}

export async function getRevisions(redis) {
  const raw = await redis.getJson(REVISIONS_KEY);
  return Array.isArray(raw)
    ? raw.filter((item) => item && typeof item === 'object' && Number.isInteger(item.version))
    : [];
}

/** Keep only the newest `max` items of a newest-first list. */
export function trimList(list, max) {
  return list.slice(0, max);
}

function summariseRevision(content, meta) {
  return {
    version: content.version,
    at: meta.at,
    by: meta.by,
    note: meta.note || '',
    products: content.products.length,
    managedSlots: Object.values(content.slots).filter((slot) => slot.publicId).length,
    content,
  };
}

async function pushRevision(redis, content, meta) {
  const list = await getRevisions(redis);
  const next = trimList(
    [summariseRevision(content, meta), ...list.filter((item) => item.version !== content.version)],
    MAX_REVISIONS,
  );
  await redis.setJson(REVISIONS_KEY, next);
  return next;
}

export async function getAudit(redis) {
  const raw = await redis.getJson(AUDIT_KEY);
  return Array.isArray(raw) ? raw.filter((item) => item && typeof item === 'object') : [];
}

export async function appendAudit(redis, entry, now = Date.now()) {
  const list = await getAudit(redis);
  const next = trimList([{ at: new Date(now).toISOString(), ...entry }, ...list], MAX_AUDIT);
  await redis.setJson(AUDIT_KEY, next);
  return next;
}

/**
 * Publish the current draft as the next version.
 * @param {{ command: Function, getJson: Function, setJson: Function }} redis
 * @param {{ by: string, note?: string, now?: number }} meta
 */
export async function publishDraft(redis, { by, note = '', now = Date.now() } = {}) {
  const published = await getPublished(redis);
  const draft = await getDraft(redis);
  const nextVersion = Math.max(published.version, draft.version) + 1;
  const document = normaliseContent({
    ...draft,
    version: nextVersion,
    updatedAt: new Date(now).toISOString(),
    slots: Object.fromEntries(
      SLOT_KEYS.map((key) => [key, draft.slots[key] ?? published.slots[key] ?? seedJson.slots[key]]),
    ),
  });
  const checked = validateContent(document);
  if (!checked.ok) throw new Error(`Refusing to publish invalid content: ${checked.errors.join('; ')}`);
  await redis.setJson(PUBLISHED_KEY, checked.data);
  await redis.setJson(DRAFT_KEY, checked.data);
  await pushRevision(redis, checked.data, { at: now, by, note: note || `Published v${nextVersion}` });
  await appendAudit(redis, { action: 'publish', by, version: nextVersion, note: note || '' }, now);
  return checked.data;
}

/**
 * Restore an earlier revision's content as the next published version.
 * @param {{ command: Function, getJson: Function, setJson: Function }} redis
 * @param {number} revisionVersion
 * @param {{ by: string, now?: number }} meta
 */
export async function restoreRevision(redis, revisionVersion, { by, now = Date.now() } = {}) {
  const revisions = await getRevisions(redis);
  const target = revisions.find((item) => item.version === revisionVersion);
  if (!target) return null;
  const published = await getPublished(redis);
  const nextVersion = Math.max(published.version, ...revisions.map((item) => item.version)) + 1;
  const restored = normaliseContent({
    ...target.content,
    version: nextVersion,
    updatedAt: new Date(now).toISOString(),
  });
  const checked = validateContent(restored);
  if (!checked.ok) throw new Error(`Refusing to restore invalid content: ${checked.errors.join('; ')}`);
  await redis.setJson(PUBLISHED_KEY, checked.data);
  await redis.setJson(DRAFT_KEY, checked.data);
  await pushRevision(redis, checked.data, { at: now, by, note: `Rollback to v${revisionVersion}` });
  await appendAudit(redis, { action: 'rollback', by, version: nextVersion, from: revisionVersion }, now);
  return checked.data;
}

/**
 * Attach a verified upload straight to the published document. The site reads
 * /api/public at runtime, so this makes the new asset live immediately.
 * @param {{ getJson: Function, setJson: Function }} redis
 * @param {string} key slot key
 * @param {object} entry verified managed slot entry
 * @param {{ now?: number }} [meta]
 */
export async function setSlotPublished(redis, key, entry, { now = Date.now() } = {}) {
  const slot = SLOT_MAP[key];
  if (!slot) throw new Error(`Unknown slot: ${key}`);
  const published = await getPublished(redis);
  const next = normaliseContent({
    ...published,
    version: published.version + 1,
    updatedAt: new Date(now).toISOString(),
    slots: { ...published.slots, [key]: entry },
  });
  const checked = validateContent(next);
  if (!checked.ok) throw new Error(`Refusing to publish invalid content: ${checked.errors.join('; ')}`);
  await redis.setJson(PUBLISHED_KEY, checked.data);
  return checked.data;
}

/** Reset one slot in the draft back to its committed seed asset. */
export async function resetSlotInDraft(redis, key) {
  const slot = SLOT_MAP[key];
  if (!slot) throw new Error(`Unknown slot: ${key}`);
  const draft = await getDraft(redis);
  const next = normaliseContent({ ...draft, slots: { ...draft.slots, [key]: seedJson.slots[key] } });
  return saveDraft(redis, next);
}

/** Update one slot in the draft after the server has verified the asset. */
export async function setSlotInDraft(redis, key, entry) {
  const draft = await getDraft(redis);
  const next = normaliseContent({ ...draft, slots: { ...draft.slots, [key]: entry } });
  return saveDraft(redis, next);
}

/** Update product names/prices in the draft. */
export async function setProductsInDraft(redis, products) {
  const draft = await getDraft(redis);
  const next = normaliseContent({ ...draft, products });
  return saveDraft(redis, next);
}

/** GET helpers that never throw for callers that just want the current state. */
export async function getContentState(redis) {
  const [published, draft, revisions, audit] = await Promise.all([
    getPublished(redis),
    getDraft(redis),
    getRevisions(redis),
    getAudit(redis),
  ]);
  return {
    published,
    draft,
    dirty: isDirty(draft, published),
    revisions: revisions.map(({ content: _content, ...summary }) => summary),
    audit,
  };
}

/**
 * Fire the Vercel deploy hook after a publish. Never throws: the publish has
 * already succeeded and the next deployment is only a rebuild trigger.
 * @param {Record<string, string | undefined>} env
 */
export async function triggerDeployHook(env, fetchImpl = fetch) {
  const url = env.VERCEL_DEPLOY_HOOK_URL;
  if (!url) return { triggered: false, reason: 'not_configured' };
  if (!isHttpsUrl(url)) return { triggered: false, reason: 'invalid_url' };
  try {
    const response = await fetchImpl(url, { method: 'POST' });
    return { triggered: response.ok, status: response.status };
  } catch (error) {
    console.error(`[publish] deploy hook failed: ${error.message}`);
    return { triggered: false, reason: 'request_failed' };
  }
}
