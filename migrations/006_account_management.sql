-- One-time codes for "forgot password". Only a hash of the code is stored; a code is single use,
-- expires quickly and can be guessed only a few times.
CREATE TABLE password_reset_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash char(64) NOT NULL,
  attempts smallint NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT password_reset_codes_attempts_valid CHECK (attempts >= 0),
  CONSTRAINT password_reset_codes_expiry_valid CHECK (expires_at > created_at)
);

CREATE INDEX idx_password_reset_codes_user_recent
  ON password_reset_codes (user_id, created_at DESC);
