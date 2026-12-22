-- Google is the only way to sign in, so no password or reset code is stored any more.
DROP TABLE password_reset_codes;

ALTER TABLE users DROP COLUMN password_hash;
