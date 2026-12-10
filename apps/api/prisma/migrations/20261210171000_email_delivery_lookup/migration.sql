-- A webhook arrives with no session and no tenant, and email_deliveries is under row-level
-- security like every other tenant table. This narrow SECURITY DEFINER function is the one way in:
-- it answers a single question (which delivery row has this provider id, and who owns it) and
-- returns nothing else, so the receiver can set the tenant before it writes. Same shape as
-- portal_account_token_by_hash and portal_customer_by_user.

CREATE OR REPLACE FUNCTION email_delivery_by_provider_id(p_provider_message_id text)
RETURNS TABLE (id uuid, organization_id uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT d.id, d.organization_id
  FROM email_deliveries d
  WHERE d.provider_message_id = p_provider_message_id
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION email_delivery_by_provider_id(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION email_delivery_by_provider_id(text) TO nexadesk_app;
