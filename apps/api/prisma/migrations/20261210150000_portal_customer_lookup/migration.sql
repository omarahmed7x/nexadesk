-- A portal sign-in happens before a session exists, and the customer row is tenant data under
-- row-level security. This one function answers the single question the sign-in needs: which
-- customer account belongs to this user, in which organization.
CREATE OR REPLACE FUNCTION portal_customer_by_user(p_user_id uuid)
RETURNS SETOF "customers"
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT * FROM "customers" WHERE "user_id" = p_user_id AND "deleted_at" IS NULL LIMIT 1;
$$;

REVOKE ALL ON FUNCTION portal_customer_by_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION portal_customer_by_user(uuid) TO nexadesk_app;
