import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTPayload } from 'jose';

import { env } from '../config/env.js';
import type { VerifiedExternalIdentity } from '../domain/external-identity.js';
import { AppError } from '../errors/app-error.js';

const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const googleJwks = createRemoteJWKSet(
  new URL('https://www.googleapis.com/oauth2/v3/certs'),
  { timeoutDuration: 5_000 },
);

function validEmail(value: string): boolean {
  return value.length <= 255 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function googleIdentityFromClaims(payload: JWTPayload): VerifiedExternalIdentity {
  const subject = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!subject || subject.length > 255 || !validEmail(email) || payload.email_verified !== true) {
    throw new AppError(401, 'INVALID_GOOGLE_TOKEN');
  }

  const hostedDomain = typeof payload.hd === 'string' ? payload.hd.trim() : '';
  const displayName = typeof payload.name === 'string' ? payload.name.trim().slice(0, 100) : '';

  return {
    provider: 'google',
    subject,
    email,
    ...(displayName ? { displayName } : {}),
    // Google is authoritative for Gmail and hosted Workspace addresses. Other
    // verified addresses need an explicit account-linking step when they clash.
    emailAuthoritative: email.endsWith('@gmail.com') || Boolean(hostedDomain),
  };
}

export function assertGoogleAuthorizedParty(
  payload: JWTPayload,
  allowedClientIds: readonly string[],
): void {
  if (typeof payload.azp === 'string' && !allowedClientIds.includes(payload.azp)) {
    throw new AppError(401, 'INVALID_GOOGLE_TOKEN');
  }
}

export async function verifyGoogleIdToken(idToken: string): Promise<VerifiedExternalIdentity> {
  if (env.googleOauthClientIds.length === 0) {
    throw new AppError(503, 'GOOGLE_SIGN_IN_UNAVAILABLE');
  }

  try {
    const { payload } = await jwtVerify(idToken, googleJwks, {
      algorithms: ['RS256'],
      audience: env.googleOauthClientIds,
      issuer: GOOGLE_ISSUERS,
    });

    assertGoogleAuthorizedParty(payload, env.googleOauthClientIds);
    return googleIdentityFromClaims(payload);
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof joseErrors.JWKSTimeout || error instanceof TypeError) {
      throw new AppError(503, 'GOOGLE_SIGN_IN_UNAVAILABLE');
    }
    throw new AppError(401, 'INVALID_GOOGLE_TOKEN');
  }
}
