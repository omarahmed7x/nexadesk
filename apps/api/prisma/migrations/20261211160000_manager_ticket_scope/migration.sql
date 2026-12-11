-- The manager role keeps the department scope (docs/05 §3, Omar's decision of 11 Dec 2026).
--
-- `tickets.view.all` means "every ticket in the organization". The seeded manager role held it,
-- which would have made the manager's department scope dead on arrival. Owner and admin keep it;
-- the system manager role loses it, for the roles that already exist as well as the ones created
-- after this migration.
--
-- Additive in effect: no table is altered, one grant row per system manager role is removed.

DELETE FROM "role_permissions" rp
USING "roles" r, "permissions" p
WHERE rp."role_id" = r."id"
  AND rp."permission_id" = p."id"
  AND r."key" = 'manager'
  AND r."is_system" = true
  AND p."key" = 'tickets.view.all';
