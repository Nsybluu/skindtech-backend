import { z } from 'zod';

import { skinConcerns, skinSensitivities, skinTypes } from '../domain/skin-profile.js';

export const skinProfileSchema = z
  .object({
    skinType: z.enum(skinTypes),
    sensitivity: z.enum(skinSensitivities),
    concerns: z.array(z.enum(skinConcerns)).max(skinConcerns.length),
    ingredientsToAvoid: z.string().trim().max(1_000),
  })
  .strict()
  .refine((profile) => new Set(profile.concerns).size === profile.concerns.length, {
    message: 'duplicate concerns',
    path: ['concerns'],
  });

export const aiTrainingConsentSchema = z.object({ granted: z.boolean() }).strict();
