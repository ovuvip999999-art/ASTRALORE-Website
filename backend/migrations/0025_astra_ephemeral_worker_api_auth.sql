-- Bind ephemeral worker bearer tokens to the existing private worker API.
-- Disabled by default at the API layer; this migration does not enable job generation.
-- Enrollment codes inherit an owner-selected request origin. The worker cannot
-- choose or elevate its own origin while redeeming a code.

alter table public.astra_worker_enrollment_codes
  add column if not exists request_origin text not null default 'internal'
  check (request_origin in ('internal', 'public'));

alter table public.astra_ephemeral_worker_sessions
  add column if not exists request_origin text not null default 'internal'
  check (request_origin in ('internal', 'public'));

-- Preserve the one-time code's server-assigned origin in the session.
create or replace function public.astra_enroll_ephemeral_worker(
  p_enrollment_code_hash text,
  p_session_token_hash text,
  p_session_nonce uuid,
  p_gpu_uuid text,
  p_runtime_label text
)
returns table(host_id text, gpu_uuid text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code public.astra_worker_enrollment_codes;
  v_gpu public.astra_gpu_devices;
begin
  if p_enrollment_code_hash is null or p_enrollment_code_hash !~ '^[0-9a-f]{64}$'
     or p_session_token_hash is null or p_session_token_hash !~ '^[0-9a-f]{64}$'
     or p_session_nonce is null
     or p_gpu_uuid is null or p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}$'
     or p_runtime_label is null or char_length(trim(p_runtime_label)) not between 1 and 64 then
    raise exception 'Invalid worker enrollment parameters' using errcode = '22023';
  end if;

  select * into v_code from public.astra_worker_enrollment_codes
   where code_hash = p_enrollment_code_hash
     and used_at is null
     and expires_at > now()
     and gpu_uuid = p_gpu_uuid
   for update;
  if not found then return; end if;

  -- Re-check approval at redemption; owner changes after code issuance block enrollment.
  select * into v_gpu from public.astra_gpu_devices d
   where d.host_id = v_code.host_id
     and d.gpu_uuid = v_code.gpu_uuid
     and d.enabled = true
     and d.observed_at > now() - interval '30 seconds'
     and d.observed_at <= now() + interval '5 seconds'
     and (d.quarantined_until is null or d.quarantined_until <= now())
   for share;
  if not found then return; end if;

  update public.astra_worker_enrollment_codes
     set used_at = now()
   where id = v_code.id;

  return query
    insert into public.astra_ephemeral_worker_sessions
      (session_token_hash, session_nonce, host_id, gpu_uuid, runtime_label,
       expires_at, request_origin)
    values
      (p_session_token_hash, p_session_nonce, v_code.host_id, v_code.gpu_uuid,
       trim(p_runtime_label), now() + interval '12 hours', v_code.request_origin)
    returning astra_ephemeral_worker_sessions.host_id,
              astra_ephemeral_worker_sessions.gpu_uuid,
              astra_ephemeral_worker_sessions.expires_at;
end;
$$;

revoke all on function public.astra_enroll_ephemeral_worker(text,text,uuid,text,text)
  from public, anon, authenticated;
grant execute on function public.astra_enroll_ephemeral_worker(text,text,uuid,text,text)
  to service_role;

-- Owner/service-role issuance can explicitly bind a worker to the public
-- queue as well as the internal queue. The legacy three-argument RPC above
-- remains internal-only for backwards compatibility.
create or replace function public.astra_create_worker_enrollment_code(
  p_host_id text,
  p_gpu_uuid text,
  p_ttl_seconds integer,
  p_request_origin text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $
declare
  v_code text;
begin
  if p_host_id is null or char_length(trim(p_host_id)) not between 1 and 128
     or p_gpu_uuid is null or p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}-- live session, recent heartbeat, and currently approved/fresh GPU inventory.
create or replace function public.astra_authenticate_ephemeral_worker(
  p_session_token_hash text
)
returns table(request_origin text, host_id text, gpu_uuid text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_session_token_hash is null or p_session_token_hash !~ '^[0-9a-f]{64}$' then
    return;
  end if;

  return query
    select s.request_origin, s.host_id, s.gpu_uuid
      from public.astra_ephemeral_worker_sessions s
      join public.astra_gpu_devices d
        on d.host_id = s.host_id and d.gpu_uuid = s.gpu_uuid
     where s.session_token_hash = p_session_token_hash
       and s.revoked_at is null
       and s.expires_at > now()
       and s.created_at + interval '12 hours' > now()
       and s.last_heartbeat_at is not null
       and s.last_heartbeat_at > now() - interval '75 seconds'
       and d.enabled = true
       and d.observed_at > now() - interval '30 seconds'
       and d.observed_at <= now() + interval '5 seconds'
       and (d.quarantined_until is null or d.quarantined_until <= now())
     for share of s, d;
end;
$$;

revoke all on function public.astra_authenticate_ephemeral_worker(text)
  from public, anon, authenticated;
grant execute on function public.astra_authenticate_ephemeral_worker(text)
  to service_role;

comment on function public.astra_authenticate_ephemeral_worker(text) is
  'Validates an ephemeral worker session for one API request; requires a fresh heartbeat and owner-approved fresh GPU. Does not grant job/model approval.';

     or p_ttl_seconds is null or p_ttl_seconds not between 60 and 1800
     or p_request_origin is null or p_request_origin not in ('internal', 'public') then
    raise exception 'Invalid worker enrollment request' using errcode = '22023';
  end if;

  perform 1 from public.astra_gpu_devices d
   where d.host_id = trim(p_host_id)
     and d.gpu_uuid = p_gpu_uuid
     and d.enabled = true
     and d.observed_at > now() - interval '30 seconds'
     and d.observed_at <= now() + interval '5 seconds'
     and (d.quarantined_until is null or d.quarantined_until <= now())
   for share;
  if not found then
    raise exception 'GPU is not owner-approved and freshly observed' using errcode = '42501';
  end if;

  v_code := encode(gen_random_bytes(32), 'hex');
  insert into public.astra_worker_enrollment_codes
    (code_hash, host_id, gpu_uuid, expires_at, request_origin)
  values
    (encode(digest(v_code, 'sha256'), 'hex'), trim(p_host_id), p_gpu_uuid,
     now() + make_interval(secs => p_ttl_seconds), p_request_origin);
  return v_code;
end;
$;

revoke all on function public.astra_create_worker_enrollment_code(text,text,integer,text)
  from public, anon, authenticated;
grant execute on function public.astra_create_worker_enrollment_code(text,text,integer,text)
  to service_role;

-- Every worker API request revalidates the ephemeral bearer token against a
-- live session, recent heartbeat, and currently approved/fresh GPU inventory.
create or replace function public.astra_authenticate_ephemeral_worker(
  p_session_token_hash text
)
returns table(request_origin text, host_id text, gpu_uuid text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_session_token_hash is null or p_session_token_hash !~ '^[0-9a-f]{64}$' then
    return;
  end if;

  return query
    select s.request_origin, s.host_id, s.gpu_uuid
      from public.astra_ephemeral_worker_sessions s
      join public.astra_gpu_devices d
        on d.host_id = s.host_id and d.gpu_uuid = s.gpu_uuid
     where s.session_token_hash = p_session_token_hash
       and s.revoked_at is null
       and s.expires_at > now()
       and s.created_at + interval '12 hours' > now()
       and s.last_heartbeat_at is not null
       and s.last_heartbeat_at > now() - interval '75 seconds'
       and d.enabled = true
       and d.observed_at > now() - interval '30 seconds'
       and d.observed_at <= now() + interval '5 seconds'
       and (d.quarantined_until is null or d.quarantined_until <= now())
     for share of s, d;
end;
$$;

revoke all on function public.astra_authenticate_ephemeral_worker(text)
  from public, anon, authenticated;
grant execute on function public.astra_authenticate_ephemeral_worker(text)
  to service_role;

comment on function public.astra_authenticate_ephemeral_worker(text) is
  'Validates an ephemeral worker session for one API request; requires a fresh heartbeat and owner-approved fresh GPU. Does not grant job/model approval.';
