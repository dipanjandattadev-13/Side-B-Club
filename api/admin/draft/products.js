/* PUT /api/admin/draft/products - edit product names and USD prices in the draft. */

import { defineAdminRoute } from '../../../server/admin-route.js';
import { HttpError } from '../../../server/http.js';
import { ProductsUpdateSchema, parseWith, MAX_PRODUCTS } from '../../../shared/schema.js';
import { PRODUCT_IDS } from '../../../src/data/catalogue.js';
import { appendAudit, getDraft, getPublished, isDirty, setProductsInDraft } from '../../../server/content-store.js';
import { LIMITS } from '../../../server/rate-limit.js';

export default defineAdminRoute({
  methods: ['PUT'],
  mutation: true,
  rateLimit: { ...LIMITS.edit, by: 'session' },
  async handler({ redis, session, body }) {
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
