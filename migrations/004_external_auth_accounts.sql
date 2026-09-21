ALTER TABLE auth_accounts
  ALTER COLUMN provider_user_id SET NOT NULL,
  ADD CONSTRAINT auth_accounts_provider_not_blank
    CHECK (btrim(provider) <> ''),
  ADD CONSTRAINT auth_accounts_provider_user_id_not_blank
    CHECK (btrim(provider_user_id) <> ''),
  ADD CONSTRAINT auth_accounts_user_provider_unique
    UNIQUE (user_id, provider);
