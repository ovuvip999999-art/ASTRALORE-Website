-- Harden preview receipt revocation: only the authenticated owner of the
-- matching session may revoke an active, unexpired, unused preview receipt.

create or replace function public.astra_community_revoke_consent(
  p_receipt_id uuid,
  p_user_id uuid,
  p_session_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_receipt_id is null or p_user_id is null or p_session_id is null then
    return false;
  end if;

  update private.astra_community_consent_receipts
     set revoked_at = pg_catalog.clock_timestamp()
   where receipt_id = p_receipt_id
     and user_id = p_user_id
     and session_id = p_session_id
     and purpose = 'community-consent-preview'
     and created_at <= pg_catalog.clock_timestamp()
     and expires_at > pg_catalog.clock_timestamp()
     and revoked_at is null
     and consumed_at is null
     and consumed_request_id is null;

  return found;
end;
$$;

revoke all on function public.astra_community_revoke_consent(uuid,uuid,uuid)
  from public, anon, authenticated;

grant execute on function public.astra_community_revoke_consent(uuid,uuid,uuid)
  to service_role;
