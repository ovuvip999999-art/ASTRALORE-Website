-- Durable, exact-request consent for community inference.
-- This migration is source-only until explicitly reviewed and applied.
-- Receipt data is private-schema; public RPC entry points are service-role-only. The
-- trusted API must authenticate the user, validate the active Supabase session,
-- display the disclosure, and receive an explicit affirmative user action
-- before calling the issue RPC.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists private.astra_community_consent_receipts (
  receipt_id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  purpose text not null default 'community-inference'
    check (purpose = 'community-inference'),
  consent_version integer not null check (consent_version = 1),
  conversation_id text not null
    check (conversation_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'),
  destination_worker_id text not null
    check (destination_worker_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$'),
  model_id text not null check (char_length(model_id) between 1 and 160),
  model_revision text not null check (model_revision ~ '^sha256:[a-f0-9]{64}$'),
  payload_sha256 text not null check (payload_sha256 ~ '^[a-f0-9]{64}$'),
  context_sha256 text not null check (context_sha256 ~ '^[a-f0-9]{64}$'),
  binding_sha256 text not null check (binding_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  consumed_at timestamptz,
  consumed_request_id text unique,
  constraint astra_community_consent_expiry_window check (
    expires_at > created_at and
    expires_at <= created_at + interval '10 minutes'
  ),
  constraint astra_community_consent_consumption_pair check (
    (consumed_at is null and consumed_request_id is null) or
    (consumed_at is not null and consumed_request_id is not null)
  ),
  constraint astra_community_consent_request_id check (
    consumed_request_id is null or
    consumed_request_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
  )
);

create index if not exists astra_community_consent_user_created_idx
  on private.astra_community_consent_receipts (user_id, created_at desc);
create index if not exists astra_community_consent_expiry_idx
  on private.astra_community_consent_receipts (expires_at)
  where revoked_at is null and consumed_at is null;

alter table private.astra_community_consent_receipts enable row level security;
revoke all on table private.astra_community_consent_receipts
  from public, anon, authenticated, service_role;

comment on table private.astra_community_consent_receipts is
  'Short-lived, exact-request consent receipts. Stores SHA-256 digests and binding metadata only; never stores prompt/context plaintext.';

create or replace function public.astra_community_issue_consent(
  p_user_id uuid,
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
  if p_user_id is null or p_session_id is null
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
    raise exception 'Invalid community consent binding' using errcode = '22023';
  end if;

  insert into private.astra_community_consent_receipts (
    user_id, session_id, conversation_id, destination_worker_id,
    model_id, model_revision, payload_sha256, context_sha256,
    binding_sha256, consent_version, created_at, expires_at
  ) values (
    p_user_id, p_session_id, p_conversation_id, p_destination_worker_id,
    p_model_id, pg_catalog.lower(p_model_revision), p_payload_sha256,
    p_context_sha256, p_binding_sha256, p_consent_version, v_now, p_expires_at
  ) returning receipt_id into v_receipt_id;

  return v_receipt_id;
end;
$$;

create or replace function public.astra_community_consume_consent(
  p_receipt_id uuid,
  p_request_id text,
  p_user_id uuid,
  p_session_id uuid,
  p_conversation_id text,
  p_destination_worker_id text,
  p_model_id text,
  p_model_revision text,
  p_payload_sha256 text,
  p_context_sha256 text,
  p_binding_sha256 text,
  p_consent_version integer
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_receipt_id is null or p_request_id is null
     or p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
     or p_user_id is null or p_session_id is null
     or p_conversation_id is null or p_destination_worker_id is null
     or p_model_id is null or p_model_revision is null
     or p_payload_sha256 is null or p_context_sha256 is null
     or p_binding_sha256 is null or p_consent_version <> 1 then
    return false;
  end if;

  update private.astra_community_consent_receipts
     set consumed_at = pg_catalog.clock_timestamp(),
         consumed_request_id = p_request_id
   where receipt_id = p_receipt_id
     and user_id = p_user_id
     and session_id = p_session_id
     and purpose = 'community-inference'
     and consent_version = p_consent_version
     and conversation_id = p_conversation_id
     and destination_worker_id = p_destination_worker_id
     and model_id = p_model_id
     and model_revision = pg_catalog.lower(p_model_revision)
     and payload_sha256 = p_payload_sha256
     and context_sha256 = p_context_sha256
     and binding_sha256 = p_binding_sha256
     and created_at <= pg_catalog.clock_timestamp()
     and expires_at > pg_catalog.clock_timestamp()
     and revoked_at is null
     and consumed_at is null
     and consumed_request_id is null;

  return found;
end;
$$;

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
     and revoked_at is null;

  return found;
end;
$$;

revoke all on function public.astra_community_issue_consent(uuid,uuid,text,text,text,text,text,text,text,integer,timestamptz)
  from public, anon, authenticated;
revoke all on function public.astra_community_consume_consent(uuid,text,uuid,uuid,text,text,text,text,text,text,text,integer)
  from public, anon, authenticated;
revoke all on function public.astra_community_revoke_consent(uuid,uuid,uuid)
  from public, anon, authenticated;

grant execute on function public.astra_community_issue_consent(uuid,uuid,text,text,text,text,text,text,text,integer,timestamptz)
  to service_role;
grant execute on function public.astra_community_consume_consent(uuid,text,uuid,uuid,text,text,text,text,text,text,text,integer)
  to service_role;
grant execute on function public.astra_community_revoke_consent(uuid,uuid,uuid)
  to service_role;
