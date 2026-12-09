-- Email verification is now required before signing in.
--
-- Accounts that already existed were created when no confirmation was ever asked for,
-- and there is no address to prove after the fact. Locking them out would break working
-- administration accounts, so they are treated as confirmed from their creation date.
-- New accounts start unconfirmed and must confirm the address before their first sign-in.
UPDATE "users"
SET "email_verified_at" = COALESCE("created_at", now())
WHERE "email_verified_at" IS NULL;
