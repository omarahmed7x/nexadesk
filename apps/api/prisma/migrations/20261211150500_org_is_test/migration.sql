-- Test tenants, marked and hidden by default (platform administration, 11 Dec 2026).
--
-- The e2e suites register real organizations through the real API, and until they ran against
-- their own database they left thousands of fixture tenants in the development database. A
-- platform screen that opens on 4,000 generated names is useless, and deleting the rows would
-- destroy evidence.
--
-- So a tenant created from a reserved test domain (RFC 2606: example.test) is marked here and
-- the platform list hides it unless the administrator asks to see it. Additive: one column and
-- one update over rows whose owner address is a test address.

ALTER TABLE "organizations" ADD COLUMN "is_test" BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE "organizations" o
SET "is_test" = TRUE
FROM "users" u
WHERE u."id" = o."owner_user_id"
  AND (u."email" LIKE '%@example.test' OR u."email" LIKE '%@example.com');

CREATE INDEX "organizations_is_test_idx" ON "organizations"("is_test");
