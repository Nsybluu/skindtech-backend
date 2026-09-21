import { z } from 'zod';

export const scanListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().min(1).max(1_024).optional(),
  })
  .strict();

export const scanIdSchema = z.string().uuid();

export const deleteAccountSchema = z
  .object({
    password: z.string().min(8).max(128).optional(),
  })
  .strict();
