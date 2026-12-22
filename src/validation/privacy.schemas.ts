import { z } from 'zod';

export const scanListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().min(1).max(1_024).optional(),
  })
  .strict();

export const scanIdSchema = z.string().uuid();

/** Most scans one "delete selected" request may name. Larger cleanups use `DELETE /scans`. */
export const MAX_SCAN_SELECTION = 50;

/**
 * Body of `DELETE /scans/selection`: 1-50 distinct scan ids. The owner always comes from the
 * access token, never from the body, and unknown fields are rejected.
 */
export const scanSelectionSchema = z
  .object({
    ids: z
      .array(z.string().uuid())
      .min(1)
      .max(MAX_SCAN_SELECTION)
      // UUIDs compare case-insensitively, so "A…" and "a…" are the same scan.
      .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, {
        message: 'duplicate_ids',
      }),
  })
  .strict();

/** The access token alone identifies the account, so `DELETE /account` takes an empty body. */
export const deleteAccountSchema = z.object({}).strict();
