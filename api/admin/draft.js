/* /api/admin/draft - unpublished edits before Publish.
     PUT  edit product names and USD prices in the draft
     POST throw away unpublished edits (draft = published)
   Both methods share one Vercel Function to stay within the Hobby plan's
   12-function limit. */

import { defineAdminRoute } from '../../server/admin-route.js';
import { HttpError } from '../../server/http.js';
import { ProductsUpdateSchema, parseWith, MAX_PRODUCTS, z } from '../../shared/schema.js';
import { PRODUCT_IDS } from '../../src/data/catalogue.js';
import {
  appendAudit,
  getDraft,
  getPublished,
  isDirty,
  saveDraft,
  setProductsInDraft,
} from '../../server/content-store.js';
import { LIMITS } from '../../server/rate-limit.js';

const DiscardSchema = z.object({}).strict();

export default defineAdminRoute({
  methods: ['PUT', 'POST'],
  mutation: true,
  rateLimit: { ...LIMITS.edit, by: 'session' },
  async handler({ req, redis, session, body }) {
    if (String(req.method || '').toUpperCase() === 'POST') {
      if (body !== null) {
        const parsed = parseWith(DiscardSchema, body);
        if (!parsed.ok) throw new HttpError(400, parsed.errors.join('; '), 'invalid_request');
      }
      const published = await getPublished(redis);
      const draft = await saveDraft(redis, published);
      await appendAudit(redis, { action: 'draft.discard', by: session.login });
      return { status: 200, body: { draft, dirty: false } };
    }

    const parsed = parseWith(ProductsUpdateSchema, body);
    if (!parsed.ok) throw new HttpError(400, parsed.errors.join('; '), 'invalid_products');
    const products = parsed.data.products;
    if (products.length > MAX_PRODUCTS)
      throw new HttpError(400, `At most ${MAX_PRODUCTS} products are allowed`, 'invalid_products');

    // The catalogue is fixed: the same 13 ids, in order. Unknown ids are rejected.
    const ids = products.map((product) => product.id);
    if (ids.length !== PRODUCT_IDS.length || PRODUCT_IDS.some((id, index) => ids[index] !== id)) {
      throw new HttpError(400, 'Product ids must match the fixed catalogue exactly', 'invalid_products');
    }
    for (const product of products) {
      const hasControl = [...product.name].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);
      if (/[<>]/.test(product.name) || hasControl) {
        throw new HttpError(
          400,
          `Product "${product.id}" name contains characters that are not allowed`,
          'invalid_products',
        );
      }
    }

    const draft = await setProductsInDraft(redis, products);
    const published = await getPublished(redis);
    await appendAudit(redis, { action: 'products.update', by: session.login, products: products.length });
    return { status: 200, body: { draft: await getDraft(redis), dirty: isDirty(draft, published) } };
  },
});
