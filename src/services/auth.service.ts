import { randomUUID } from 'node:crypto';

import type { PoolClient } from 'pg';

import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import type { AuthResult, AuthUser, DeviceInfo } from '../domain/auth.js';
import type { VerifiedExternalIdentity } from '../domain/external-identity.js';
import { canRetryRotatedSession } from '../domain/session-policy.js';
import { AppError } from '../errors/app-error.js';
import { hashPassword, performDummyPasswordCheck, verifyPassword } from './password.service.js';
import {
  createAccessToken,
  createRefreshToken,
  hashRefreshToken,
} from './token.service.js';

type UserRow = {
  id: string;
  email: string;
  password_hash: string | null;
  display_name: string | null;
};

type RefreshSessionRow = UserRow & {
  session_id: string;
  family_id: string;
  platform: DeviceInfo['platform'];
  device_name: string | null;
  expires_at: Date;
  revoked_at: Date | null;
  revoked_reason: string | null;
  replaced_by_session_id: string | null;
  within_reuse_grace: boolean;
  family_has_active_session: boolean;
};

type SessionOwnerRow = {
  user_id: string;
};

type ExternalAccountRow = UserRow & {
  account_id: string;
};

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name || row.email.split('@')[0] || 'SKINDTECH User',
  };
}

function defaultDisplayName(email: string): string {
  return (email.split('@')[0] || 'SKINDTECH User').slice(0, 100);
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

async function lockSessionOwner(client: PoolClient, tokenHash: string): Promise<boolean> {
  const owner = await client.query<SessionOwnerRow>(
    'SELECT user_id FROM auth_sessions WHERE token_hash = $1',
    [tokenHash],
  );
  const userId = owner.rows[0]?.user_id;
  if (!userId) return false;

  // Serialize refresh and logout decisions for every session family owned by
  // this user so a grace retry cannot race a family-wide revocation.
  const lock = await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
  return lock.rowCount === 1;
}

async function lockExternalIdentity(
  client: PoolClient,
  identity: VerifiedExternalIdentity,
): Promise<void> {
  // Keep account creation deterministic when the same identity or email signs
  // in concurrently. The database constraints remain the final safety net.
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `${identity.provider}:${identity.subject}`,
  ]);
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [identity.email]);
}

async function issueSession(
  client: PoolClient,
  user: UserRow,
  device: DeviceInfo,
  familyId: string = randomUUID(),
): Promise<AuthResult & { sessionId: string }> {
  const sessionId = randomUUID();
  const refreshToken = createRefreshToken();
  const tokenHash = hashRefreshToken(refreshToken);
  const expiresAt = new Date(Date.now() + env.refreshTokenTtlDays * 24 * 60 * 60 * 1_000);

  await client.query(
    `
      INSERT INTO auth_sessions (
        id, user_id, family_id, token_hash, platform, device_name, expires_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `,
    [sessionId, user.id, familyId, tokenHash, device.platform, device.deviceName ?? null, expiresAt],
  );

  return {
    user: toAuthUser(user),
    accessToken: await createAccessToken(user.id, sessionId),
    refreshToken,
    accessTokenExpiresIn: env.jwtAccessTokenTtlSeconds,
    sessionId,
  };
}

export async function registerWithEmail(
  email: string,
  password: string,
  device: DeviceInfo,
): Promise<AuthResult> {
  const passwordHash = await hashPassword(password);

  try {
    return await withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [email]);
      const result = await client.query<UserRow>(
        `
          INSERT INTO users (email, password_hash, display_name, last_login_at)
          VALUES ($1, $2, $3, now())
          RETURNING id, email, password_hash, display_name
        `,
        [email, passwordHash, defaultDisplayName(email)],
      );
      const user = result.rows[0];
      if (!user) throw new Error('User insert returned no row');
      return issueSession(client, user, device);
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(409, 'EMAIL_ALREADY_IN_USE');
    throw error;
  }
}

export async function loginWithEmail(
  email: string,
  password: string,
  device: DeviceInfo,
): Promise<AuthResult> {
  const result = await pool.query<UserRow>(
    `
      SELECT id, email, password_hash, display_name
      FROM users
      WHERE email = $1
      LIMIT 1
    `,
    [email],
  );
  const user = result.rows[0];

  if (!user?.password_hash) {
    await performDummyPasswordCheck(password);
    throw new AppError(401, 'INVALID_CREDENTIALS');
  }

  if (!(await verifyPassword(user.password_hash, password))) {
    throw new AppError(401, 'INVALID_CREDENTIALS');
  }

  return withTransaction(async (client) => {
    await client.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    return issueSession(client, user, device);
  });
}

export async function loginWithExternalIdentity(
  identity: VerifiedExternalIdentity,
  device: DeviceInfo,
): Promise<AuthResult> {
  return withTransaction(async (client) => {
    await lockExternalIdentity(client, identity);

    const accountResult = await client.query<ExternalAccountRow>(
      `
        SELECT
          a.id AS account_id,
          u.id,
          u.email,
          u.password_hash,
          u.display_name
        FROM auth_accounts a
        JOIN users u ON u.id = a.user_id
        WHERE a.provider = $1 AND a.provider_user_id = $2
        FOR UPDATE OF a, u
      `,
      [identity.provider, identity.subject],
    );
    const existingAccount = accountResult.rows[0];
    if (existingAccount) {
      await client.query('UPDATE users SET last_login_at = now() WHERE id = $1', [
        existingAccount.id,
      ]);
      return issueSession(client, existingAccount, device);
    }

    const userResult = await client.query<UserRow>(
      `
        SELECT id, email, password_hash, display_name
        FROM users
        WHERE email = $1
        FOR UPDATE
      `,
      [identity.email],
    );
    let user = userResult.rows[0];

    if (user && !identity.emailAuthoritative) {
      throw new AppError(409, 'ACCOUNT_LINK_REQUIRED');
    }

    if (user) {
      await client.query(
        `
          UPDATE users
          SET email_verified_at = COALESCE(email_verified_at, now()),
              last_login_at = now()
          WHERE id = $1
        `,
        [user.id],
      );
    } else {
      const created = await client.query<UserRow>(
        `
          INSERT INTO users (
            email, password_hash, display_name, email_verified_at, last_login_at
          )
          VALUES ($1, NULL, $2, now(), now())
          RETURNING id, email, password_hash, display_name
        `,
        [identity.email, identity.displayName ?? defaultDisplayName(identity.email)],
      );
      user = created.rows[0];
      if (!user) throw new Error('External user insert returned no row');
    }

    await client.query(
      `
        INSERT INTO auth_accounts (user_id, provider, provider_user_id)
        VALUES ($1, $2, $3)
      `,
      [user.id, identity.provider, identity.subject],
    );

    return issueSession(client, user, device);
  });
}

export async function rotateRefreshToken(refreshToken: string): Promise<AuthResult> {
  const tokenHash = hashRefreshToken(refreshToken);

  const result = await withTransaction(async (client) => {
    if (!(await lockSessionOwner(client, tokenHash))) return { kind: 'invalid' } as const;

    const query = await client.query<RefreshSessionRow>(
      `
        SELECT
          s.id AS session_id,
          s.family_id,
          s.platform,
          s.device_name,
          s.expires_at,
          s.revoked_at,
          s.revoked_reason,
          s.replaced_by_session_id,
          (
            $2::integer > 0
            AND s.revoked_at IS NOT NULL
            AND s.revoked_at > now() - make_interval(secs => $2::integer)
          ) AS within_reuse_grace,
          EXISTS (
            SELECT 1
            FROM auth_sessions active
            WHERE active.family_id = s.family_id
              AND active.revoked_at IS NULL
              AND active.expires_at > now()
          ) AS family_has_active_session,
          u.id,
          u.email,
          u.password_hash,
          u.display_name
        FROM auth_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1
        FOR UPDATE OF s
      `,
      [tokenHash, env.refreshReuseGraceSeconds],
    );
    const session = query.rows[0];
    if (!session) return { kind: 'invalid' } as const;

    if (session.revoked_at) {
      if (canRetryRotatedSession({
        revokedReason: session.revoked_reason,
        replacedBySessionId: session.replaced_by_session_id,
        withinReuseGrace: session.within_reuse_grace,
        familyHasActiveSession: session.family_has_active_session,
      })) {
        const retry = await issueSession(
          client,
          session,
          {
            platform: session.platform,
            ...(session.device_name ? { deviceName: session.device_name } : {}),
          },
          session.family_id,
        );
        return { kind: 'success', auth: retry } as const;
      }

      if (session.replaced_by_session_id) {
        await client.query(
          `
            UPDATE auth_sessions
            SET revoked_at = COALESCE(revoked_at, now()),
                revoked_reason = COALESCE(revoked_reason, 'reuse_detected')
            WHERE family_id = $1
          `,
          [session.family_id],
        );
        return { kind: 'reuse' } as const;
      }
      return { kind: 'invalid' } as const;
    }

    if (session.expires_at.getTime() <= Date.now()) {
      await client.query(
        `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = 'expired' WHERE id = $1`,
        [session.session_id],
      );
      return { kind: 'expired' } as const;
    }

    const next = await issueSession(
      client,
      session,
      {
        platform: session.platform,
        ...(session.device_name ? { deviceName: session.device_name } : {}),
      },
      session.family_id,
    );
    await client.query(
      `
        UPDATE auth_sessions
        SET revoked_at = now(),
            revoked_reason = 'rotated',
            replaced_by_session_id = $2,
            last_used_at = now()
        WHERE id = $1
      `,
      [session.session_id, next.sessionId],
    );
    return { kind: 'success', auth: next } as const;
  });

  if (result.kind === 'success') return result.auth;
  if (result.kind === 'reuse') throw new AppError(401, 'REFRESH_TOKEN_REUSED');
  if (result.kind === 'expired') throw new AppError(401, 'REFRESH_TOKEN_EXPIRED');
  throw new AppError(401, 'INVALID_REFRESH_TOKEN');
}

export async function logoutSession(refreshToken: string): Promise<void> {
  const tokenHash = hashRefreshToken(refreshToken);
  await withTransaction(async (client) => {
    if (!(await lockSessionOwner(client, tokenHash))) return;

    await client.query(
      `
        UPDATE auth_sessions
        SET revoked_at = now(), revoked_reason = 'logout'
        WHERE family_id = (
          SELECT family_id
          FROM auth_sessions
          WHERE token_hash = $1
        )
          AND revoked_at IS NULL
      `,
      [tokenHash],
    );
  });
}

export async function logoutAllSessions(userId: string): Promise<void> {
  await withTransaction(async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    await client.query(
      `
        UPDATE auth_sessions
        SET revoked_at = now(), revoked_reason = 'logout_all'
        WHERE user_id = $1 AND revoked_at IS NULL
      `,
      [userId],
    );
  });
}

export async function getAuthUser(userId: string): Promise<AuthUser> {
  const result = await pool.query<UserRow>(
    `SELECT id, email, password_hash, display_name FROM users WHERE id = $1`,
    [userId],
  );
  const user = result.rows[0];
  if (!user) throw new AppError(401, 'UNAUTHORIZED');
  return toAuthUser(user);
}
