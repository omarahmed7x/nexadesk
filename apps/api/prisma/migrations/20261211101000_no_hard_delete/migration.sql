-- docs/03-database.md: "there is no path in the application that DELETEs an organization, a user
-- or a ticket. Real deletion is a documented admin script after exporting the data." Until now
-- that was a statement about the code only: the application role held DELETE on all three, and
-- the database would have allowed it. This migration makes the guarantee a grant, the same way
-- the audit trail is append-only (20261211095000_append_only_grants).
--
-- Additive only: no table is altered or renamed, only the privilege is taken away.

REVOKE DELETE ON "organizations" FROM nexadesk_app;
REVOKE DELETE ON "users" FROM nexadesk_app;
REVOKE DELETE ON "tickets" FROM nexadesk_app;
