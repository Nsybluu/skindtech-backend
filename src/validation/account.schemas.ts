import { z } from 'zod';

/** Names shown in the app: letters, digits and normal punctuation; no control characters. */
const displayName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((value) => !/\p{Cc}/u.test(value), { message: 'control characters' });

export const updateAccountProfileSchema = z.object({ displayName }).strict();
