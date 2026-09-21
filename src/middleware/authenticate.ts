import type { RequestHandler, Response } from 'express';

import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import type { AuthContext } from '../domain/auth.js';
import { AppError } from '../errors/app-error.js';
import { verifyAccessToken } from '../services/token.service.js';

export const authenticate: RequestHandler = async (request, response, next) => {
  try {
    const authorization = request.header('authorization');
    const match = authorization?.match(/^Bearer\s+(.+)$/i);
    if (!match?.[1]) throw new AppError(401, 'UNAUTHORIZED');

    let auth: AuthContext;
    try {
      auth = await verifyAccessToken(match[1]);
    } catch {
      throw new AppError(401, 'UNAUTHORIZED');
    }

    const session = await pool.query(
      `
        SELECT 1
        FROM auth_sessions s
        WHERE s.id = $1
          AND s.user_id = $2
          AND s.expires_at > now()
          AND (
            s.revoked_at IS NULL
            OR (
              $3::integer > 0
              AND s.revoked_reason = 'rotated'
              AND s.revoked_at > now() - make_interval(secs => $3::integer)
              AND EXISTS (
                SELECT 1
                FROM auth_sessions active
                WHERE active.family_id = s.family_id
                  AND active.revoked_at IS NULL
                  AND active.expires_at > now()
              )
            )
          )
      `,
      [auth.sessionId, auth.userId, env.accessRotationGraceSeconds],
    );
    if (session.rowCount !== 1) throw new AppError(401, 'UNAUTHORIZED');

    response.locals.auth = auth;
    next();
  } catch (error) {
    next(error);
  }
};

export function getAuthContext(response: Response): AuthContext {
  const auth = response.locals.auth as AuthContext | undefined;
  if (!auth) throw new AppError(401, 'UNAUTHORIZED');
  return auth;
}
