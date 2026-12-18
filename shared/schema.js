/* SIDE B CLUB - canonical content schema (shared/schema.js).
   Shared by the build sync, the admin API, the admin UI and the site.
   Every object is strict: unknown fields are rejected, so nothing can be
   smuggled into the content document. */

import { z } from 'zod';

export const MAX_PRODUCTS = 13;

const slotKey = z
  .string()
  .trim()
  .regex(/^[a-z0-9]+(?:\.[a-z0-9-]+)+$/, 'Slot keys look like section.name.part');

/** One media slot value: either the committed seed asset or an admin upload. */
export const SlotEntrySchema = z
  .object({
    publicId: z
      .string()
      .trim()
      .min(3)
      .max(200)
      .regex(/^[A-Za-z0-9/_-]+$/, 'Cloudinary public ids are letters, digits, / _ -')
      .nullable(),
    version: z.number().int().min(0).max(2_000_000_000),
    resourceType: z.enum(['image', 'video']),
    format: z.enum(['jpg', 'jpeg', 'png', 'webp', 'avif', 'mp4', 'webm']),
    bytes: z
      .number()
      .int()
      .positive()
      .max(100 * 1024 * 1024),
    width: z.number().int().positive().max(20000),
    height: z.number().int().positive().max(20000),
    credit: z.string().trim().max(160),
  })
  .strict();

/** Name and price of one catalogue product; the only editable text. */
export const ProductEditSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]{2,40}$/),
    name: z.string().trim().min(1).max(40),
    price: z
      .number()
      .finite()
      .min(0)
      .max(9999)
      .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
        message: 'Price can have at most 2 decimals',
      }),
  })
  .strict();

export const ContentSchema = z
  .object({
    version: z.number().int().min(1).max(1_000_000),
    updatedAt: z.iso.datetime(),
    products: z
      .array(ProductEditSchema)
      .min(1)
      .max(40)
      .refine((items) => new Set(items.map((item) => item.id)).size === items.length, {
        message: 'Product ids must be unique',
      }),
    slots: z
      .record(slotKey, SlotEntrySchema)
      .refine((value) => Object.keys(value).length <= 200, { message: 'Too many slots' }),
  })
  .strict();

/** Body of PUT /api/admin/draft/products. */
export const ProductsUpdateSchema = z
  .object({
    products: z.array(ProductEditSchema).min(1).max(40),
  })
  .strict();

/** Body of PUT /api/admin/slots/:key (the verified Cloudinary upload). */
export const SlotUpdateSchema = z
  .object({
    publicId: z
      .string()
      .trim()
      .min(3)
      .max(200)
      .regex(/^[A-Za-z0-9/_-]+$/, 'Invalid public id'),
    version: z.number().int().min(1),
    credit: z.string().trim().max(100).optional(),
  })
  .strict();

/** Body of POST /api/admin/sign-upload. */
export const SignUploadSchema = z
  .object({
    slot: z.string().trim().min(3).max(80),
    mime: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'video/mp4', 'video/webm']),
  })
  .strict();

/** Body of POST /api/admin/rollback. */
export const RollbackSchema = z
  .object({
    revision: z.number().int().min(1).max(1_000_000),
  })
  .strict();

/**
 * Flatten zod issues into readable "path: message" lines.
 * @param {import('zod').ZodError} error
 * @param {string} [prefix]
 * @returns {string[]}
 */
export function formatZodErrors(error, prefix = '') {
  if (!error?.issues) return [String(error)];
  return error.issues.map((issue) => {
    const path = [...(prefix ? [prefix] : []), ...(issue.path || [])].join('.');
    return `${path || 'content'}: ${issue.message}`;
  });
}

/**
 * Validate input against a schema without throwing.
 * @param {import('zod').ZodType} schema
 * @param {unknown} input
 * @returns {{ ok: boolean, data: any, errors: string[] }}
 */
export function parseWith(schema, input) {
  const result = schema.safeParse(input);
  if (result.success) return { ok: true, data: result.data, errors: [] };
  return { ok: false, data: null, errors: formatZodErrors(result.error) };
}

export { z };
