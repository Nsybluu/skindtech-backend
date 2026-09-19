import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { jwtVerify, SignJWT } from 'jose';

import { env } from '../config/env.js';
import type { AuthContext } from '../domain/auth.js';

const accessTokenSecret = new TextEncoder().encode(env.jwtAccessSecret);

export function createRefreshToken(): string {
  return randomBytes(48).toString('base64url');
}

export function hashRefreshToken(refreshToken: string): string {
  return createHash('sha256').update(refreshToken).digest('hex');
}

export async function createAccessToken(userId: string, sessionId: string): Promise<string> {
  const issuedAt = Math.floor(Date.now() / 1_000);
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setIssuer(env.jwtIssuer)
    .setAudience(env.jwtAudience)
    .setJti(randomUUID())
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + env.jwtAccessTokenTtlSeconds)
    .sign(accessTokenSecret);
}

export async function verifyAccessToken(accessToken: string): Promise<AuthContext> {
  const { payload } = await jwtVerify(accessToken, accessTokenSecret, {
    algorithms: ['HS256'],
    issuer: env.jwtIssuer,
    audience: env.jwtAudience,
  });

  if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
    throw new Error('Access token is missing required claims');
  }

  return { userId: payload.sub, sessionId: payload.sid };
}
