-- Accepting a portal invite happens before any session exists, so the row cannot be found under
-- row-level security. One narrow SECURITY DEFINER function does the lookup by hash and nothing else.
CREATE OR REPLACE FUNCTION portal_account_token_by_hash(p_hash text)
RETURNS SETOF "customer_account_tokens"
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT * FROM "customer_account_tokens" WHERE "token_hash" = p_hash LIMIT 1;
$$;

REVOKE ALL ON FUNCTION portal_account_token_by_hash(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION portal_account_token_by_hash(text) TO nexadesk_app;
