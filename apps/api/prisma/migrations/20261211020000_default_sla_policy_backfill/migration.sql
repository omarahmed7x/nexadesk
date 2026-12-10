-- Every organization needs a default SLA policy, or its tickets get no deadlines at all
-- (docs/06 §2, SLA-T01). New organizations get one inside the signup transaction; this backfill
-- covers the ones created before that fix. It is idempotent: an organization that already has a
-- policy on the "normal" priority is left alone, and it can be re-run safely.

INSERT INTO "sla_policies" (
    "id", "organization_id", "name", "priority",
    "first_response_minutes", "resolution_minutes",
    "pause_on_pending", "is_active", "is_default", "created_at", "updated_at"
)
SELECT
    gen_random_uuid(),
    o."id",
    'Default',
    'normal',
    240,
    1440,
    true,
    true,
    true,
    now(),
    now()
FROM "organizations" o
WHERE NOT EXISTS (
    SELECT 1 FROM "sla_policies" p
    WHERE p."organization_id" = o."id" AND p."priority" = 'normal'
);
