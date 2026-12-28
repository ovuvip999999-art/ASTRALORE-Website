-- Separate consent-preview receipts from actual inference authorization.
-- Additive migration: preserves existing receipt rows and the existing consume
-- function's strict community-inference purpose check.

alter table private.astra_community_consent_receipts
  drop constraint if exists astra_community_consent_receipts_purpose_check;

alter table private.astra_community_consent_receipts
  add constraint astra_community_consent_receipts_purpose_check
  check (purpose in ('community-consent-preview', 'community-inference'));

-- Remove the old untyped issuance RPC so callers cannot keep creating
-- community-inference receipts through the preview API's former signature.
drop function if exists public.astra_community_issue_consent(
  uuid, uuid, text, text, text, text, text, text, text, integer, timestamptz
);

create function public.astra_community_issue_consent(
  p_user_id uuid,
  p_purpose text,
  p_session_id uuid,
  p_conversation_id text,
  p_destination_worker_id text,
  p_model_id text,
  p_model_revision text,
  p_payload_sha256 text,
  p_context_sha256 text,
  p_binding_sha256 text,
  p_consent_version integer,
  p_expires_at timestamptz
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_receipt_id uuid;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  -- This RPC is deliberately preview-only. A future dispatcher must use a
  -- separately reviewed issuance RPC for community-inference purpose.
  if p_purpose is distinct from 'community-consent-preview'
     or p_user_id is null or p_session_id is null
     or p_conversation_id is null
     or p_conversation_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
     or p_destination_worker_id is null
     or p_destination_worker_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$'
     or p_model_id is null or pg_catalog.char_length(p_model_id) not between 1 and 160
     or p_model_revision is null or p_model_revision !~ '^sha256:[a-f0-9]{64}$'
     or p_payload_sha256 is null or p_payload_sha256 !~ '^[a-f0-9]{64}$'
     or p_context_sha256 is null or p_context_sha256 !~ '^[a-f0-9]{64}$'
     or p_binding_sha256 is null or p_binding_sha256 !~ '^[a-f0-9]{64}$'
     or p_consent_version <> 1
     or p_expires_at is null
     or p_expires_at <= v_now
     or p_expires_at > v_now + interval '10 minutes' then
    raise exception 'Invalid community consent preview binding' using errcode = '22023';
  end if;

  insert into private.astra_community_consent_receipts (
    user_id, purpose, session_id, conversation_id, destination_worker_id,
    model_id, model_revision, payload_sha256, context_sha256,
    binding_sha256, consent_version, created_at, expires_at
  ) values (
    p_user_id, p_purpose, p_session_id, p_conversation_id, p_destination_worker_id,
    p_model_id, pg_catalog.lower(p_model_revision), p_payload_sha256,
    p_context_sha256, p_binding_sha256, p_consent_version, v_now, p_expires_at
  ) returning receipt_id into v_receipt_id;

  return v_receipt_id;
end;
$$;

revoke all on function public.astra_community_issue_consent(
  uuid,text,uuid,text,text,text,text,text,text,text,integer,timestamptz
) from public, anon, authenticated;

grant execute on function public.astra_community_issue_consent(
  uuid,text,uuid,text,text,text,text,text,text,text,integer,timestamptz
) to service_role;

-- Defense in depth: inference consumption continues to match only the real
-- inference purpose. Preview receipts can never pass this predicate.
