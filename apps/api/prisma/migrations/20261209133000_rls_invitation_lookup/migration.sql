-- Accepting an invitation happens before any session exists: the raw token is the only
-- credential in hand, so there is no organization context to read the row with.
-- One narrow SECURITY DEFINER function returns at most the single matching invitation.

CREATE OR REPLACE FUNCTION auth_invitation_by_hash(p_hash text)
RETURNS SETOF "invitations"
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT * FROM "invitations" WHERE "token_hash" = p_hash LIMIT 1;
$$;

REVOKE ALL ON FUNCTION auth_invitation_by_hash(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_invitation_by_hash(text) TO nexadesk_app;
