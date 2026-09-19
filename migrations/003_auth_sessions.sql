ALTER TABLE users
  ADD COLUMN email_verified_at timestamptz,
  ADD COLUMN last_login_at timestamptz,
  ADD CONSTRAINT users_email_normalized
    CHECK (email = lower(btrim(email)));

CREATE UNIQUE INDEX users_email_lower_unique ON users (lower(email));

CREATE TABLE auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  token_hash char(64) NOT NULL UNIQUE,
  platform varchar(20) NOT NULL DEFAULT 'unknown',
  device_name varchar(100),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_reason varchar(50),
  replaced_by_session_id uuid REFERENCES auth_sessions(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_sessions_platform_valid
    CHECK (platform IN ('ios', 'android', 'web', 'unknown')),
  CONSTRAINT auth_sessions_expiry_valid
    CHECK (expires_at > created_at),
  CONSTRAINT auth_sessions_revocation_valid
    CHECK (
      (revoked_at IS NULL AND revoked_reason IS NULL)
      OR (revoked_at IS NOT NULL AND revoked_reason IS NOT NULL)
    )
);

CREATE INDEX idx_auth_sessions_user_active
  ON auth_sessions (user_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE INDEX idx_auth_sessions_family
  ON auth_sessions (family_id, created_at);
