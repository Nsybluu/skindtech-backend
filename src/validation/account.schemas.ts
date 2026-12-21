import { z } from 'zod';

/** Names shown in the app: letters, digits and normal punctuation; no control characters. */
const displayName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((value) => !/\p{Cc}/u.test(value), { message: 'control characters' });

export const updateAccountProfileSchema = z.object({ displayName }).strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(8).max(128),
  })
  .strict();

export const forgotPasswordSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(255),
    language: z.enum(['th', 'en']).default('th'),
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(255),
    code: z.string().trim().regex(/^\d{6}$/),
    newPassword: z.string().min(8).max(128),
  })
  .strict();
