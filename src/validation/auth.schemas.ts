import { z, type ZodType } from 'zod';

import type { DeviceInfo } from '../domain/auth.js';
import { AppError } from '../errors/app-error.js';

const email = z.string().trim().toLowerCase().email().max(255);
const password = z.string().min(8).max(128);
const refreshToken = z.string().min(32).max(512);
const googleIdToken = z.string().trim().min(100).max(16_384);

const device = z
  .object({
    platform: z.enum(['ios', 'android', 'web', 'unknown']).default('unknown'),
    deviceName: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .default({ platform: 'unknown' });

export const registerSchema = z
  .object({
    email,
    password,
    device,
  })
  .strict();

export const loginSchema = registerSchema;

export const refreshSchema = z.object({ refreshToken }).strict();
export const logoutSchema = refreshSchema;
export const googleLoginSchema = z.object({ idToken: googleIdToken, device }).strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RefreshInput = z.infer<typeof refreshSchema>;
export type GoogleLoginInput = z.infer<typeof googleLoginSchema>;

export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;

  const fields = Object.fromEntries(
    result.error.issues.map((issue) => [issue.path.join('.') || 'body', issue.code]),
  );
  throw new AppError(400, 'VALIDATION_ERROR', { fields });
}

export function toDeviceInfo(input: {
  device: { platform: DeviceInfo['platform']; deviceName?: string | undefined };
}): DeviceInfo {
  return {
    platform: input.device.platform,
    ...(input.device.deviceName ? { deviceName: input.device.deviceName } : {}),
  };
}
