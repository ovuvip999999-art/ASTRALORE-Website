-- ASTRA short-lived ephemeral worker enrollment and heartbeat presence.
-- This is presence only: it never enables a GPU, approves a model, or grants job claims.

create table if not exists public.astra_worker_enrollment_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  host_id text not null check (char_length(trim(host_id)) between 1 and 128),
  gpu_uuid text not null check (gpu_uuid ~ '^GPU-[A-Fa-f0-9-]{16,80}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.astra_ephemeral_worker_sessions (
  id uuid primary key default gen_random_uuid(),
  session_token_hash text not null unique check (session_token_hash ~ '^[0-9a-f]{64}$'),
  session_nonce uuid not null unique,
  host_id text not null check (char_length(trim(host_id)) between 1 and 128),
  gpu_uuid text not null check (gpu_uuid ~ '^GPU-[A-Fa-f0-9-]{16,80}$'),
  runtime_label text not null check (char_length(trim(runtime_label)) between 1 and 64),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_heartbeat_at timestamptz,
  revoked_at timestamptz
);

create index if not exists astra_ephemeral_worker_presence_idx
  on public.astra_ephemeral_worker_sessions(host_id, last_heartbeat_at desc)
  where revoked_at is null;

-- Every enrollment code and session must reference an already inventoried GPU.
alter table public.astra_worker_enrollment_codes
  add constraint astra_worker_enrollment_gpu_fk
  foreign key (host_id, gpu_uuid)
  references public.astra_gpu_devices(host_id, gpu_uuid)
  on delete restrict;

alter table public.astra_ephemeral_worker_sessions
  add constraint astra_ephemeral_worker_gpu_fk
  foreign key (host_id, gpu_uuid)
  references public.astra_gpu_devices(host_id, gpu_uuid)
  on delete restrict;

alter table public.astra_worker_enrollment_codes enable row level security;
alter table public.astra_ephemeral_worker_sessions enable row level security;
revoke all on public.astra_worker_enrollment_codes from public, anon, authenticated, service_role;
revoke all on public.astra_ephemeral_worker_sessions from public, anon, authenticated, service_role;

-- Admin/server-only operation. The raw enrollment code is returned exactly once;
-- only its hash is persisted. Codes expire in at most 30 minutes and are one-use.
create or replace function public.astra_create_worker_enrollment_code(
  p_host_id text,
  p_gpu_uuid text,
  p_ttl_seconds integer default 600
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text;
begin
  if p_host_id is null or char_length(trim(p_host_id)) not between 1 and 128
     or p_gpu_uuid is null or p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}
  insert into public.astra_worker_enrollment_codes(code_hash, host_id, gpu_uuid, expires_at)
  values (encode(digest(v_code, 'sha256'), 'hex'), trim(p_host_id), p_gpu_uuid,
          now() + make_interval(secs => p_ttl_seconds));
  return v_code;
end;
$$;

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
   where code_hash = p_enrollment_code_hash and used_at is null
     and expires_at > now() and gpu_uuid = p_gpu_uuid
   for update;
  if not found then return; end if;

  -- Re-check approval at redemption; an owner may disable or quarantine
  -- the device after issuing the one-time code.
  select * into v_gpu from public.astra_gpu_devices d
   where d.host_id = v_code.host_id and d.gpu_uuid = v_code.gpu_uuid
     and d.enabled = true
     and d.observed_at > now() - interval '30 seconds'
     and d.observed_at <= now() + interval '5 seconds'
     and (d.quarantined_until is null or d.quarantined_until <= now())
   for share;
  if not found then return; end if;

  update public.astra_worker_enrollment_codes set used_at = now() where id = v_code.id;
  return query
    insert into public.astra_ephemeral_worker_sessions
      (session_token_hash, session_nonce, host_id, gpu_uuid, runtime_label, expires_at)
    values (p_session_token_hash, p_session_nonce, v_code.host_id, v_code.gpu_uuid,
            trim(p_runtime_label), now() + interval '12 hours')
    returning astra_ephemeral_worker_sessions.host_id,
              astra_ephemeral_worker_sessions.gpu_uuid,
              astra_ephemeral_worker_sessions.expires_at;
end;
$$;

create or replace function public.astra_worker_presence_heartbeat(
  p_session_token_hash text,
  p_session_nonce uuid
)
returns table(online_until timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_session_token_hash is null or p_session_token_hash !~ '^[0-9a-f]{64}$'
     or p_session_nonce is null then return; end if;
  return query
    update public.astra_ephemeral_worker_sessions s
       set last_heartbeat_at = now(),
           expires_at = least(s.created_at + interval '12 hours', now() + interval '90 seconds')
     where s.session_token_hash = p_session_token_hash
       and s.session_nonce = p_session_nonce
       and s.revoked_at is null
       and s.expires_at > now()
       and s.created_at + interval '12 hours' > now()
    returning s.expires_at;
end;
$$;

create or replace function public.astra_get_ephemeral_worker_presence(p_host_id text)
returns table(is_online boolean, last_heartbeat_at timestamptz)
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.astra_ephemeral_worker_sessions s
     where s.host_id = p_host_id and s.revoked_at is null
       and s.expires_at > now()
       and s.last_heartbeat_at > now() - interval '75 seconds'
  ),
  (select max(s.last_heartbeat_at) from public.astra_ephemeral_worker_sessions s
    where s.host_id = p_host_id and s.revoked_at is null);
$$;

revoke all on function public.astra_create_worker_enrollment_code(text,text,integer) from public, anon, authenticated;
revoke all on function public.astra_enroll_ephemeral_worker(text,text,uuid,text,text) from public, anon, authenticated;
revoke all on function public.astra_worker_presence_heartbeat(text,uuid) from public, anon, authenticated;
revoke all on function public.astra_get_ephemeral_worker_presence(text) from public, anon, authenticated;
grant execute on function public.astra_create_worker_enrollment_code(text,text,integer) to service_role;
grant execute on function public.astra_enroll_ephemeral_worker(text,text,uuid,text,text) to service_role;
grant execute on function public.astra_worker_presence_heartbeat(text,uuid) to service_role;
grant execute on function public.astra_get_ephemeral_worker_presence(text) to service_role;

comment on table public.astra_ephemeral_worker_sessions is
  'Ephemeral worker presence only. Sessions do not authorize queue claims, enable GPU devices, or approve model profiles.';

     or p_ttl_seconds is null or p_ttl_seconds not between 60 and 1800 then
    raise exception 'Invalid worker enrollment request' using errcode = '22023';
  end if;
  -- Only an owner-enabled, freshly observed, non-quarantined inventory row
  -- can receive an enrollment code. This RPC cannot enable or insert a device.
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
  insert into public.astra_worker_enrollment_codes(code_hash, host_id, gpu_uuid, expires_at)
  values (encode(digest(v_code, 'sha256'), 'hex'), trim(p_host_id), p_gpu_uuid,
          now() + make_interval(secs => p_ttl_seconds));
  return v_code;
end;
$$;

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
begin
  if p_enrollment_code_hash is null or p_enrollment_code_hash !~ '^[0-9a-f]{64}$'
     or p_session_token_hash is null or p_session_token_hash !~ '^[0-9a-f]{64}$'
     or p_session_nonce is null
     or p_gpu_uuid is null or p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}$'
     or p_runtime_label is null or char_length(trim(p_runtime_label)) not between 1 and 64 then
    raise exception 'Invalid worker enrollment parameters' using errcode = '22023';
  end if;

  select * into v_code from public.astra_worker_enrollment_codes
   where code_hash = p_enrollment_code_hash and used_at is null
     and expires_at > now() and gpu_uuid = p_gpu_uuid
   for update;
  if not found then return; end if;

  update public.astra_worker_enrollment_codes set used_at = now() where id = v_code.id;
  return query
    insert into public.astra_ephemeral_worker_sessions
      (session_token_hash, session_nonce, host_id, gpu_uuid, runtime_label, expires_at)
    values (p_session_token_hash, p_session_nonce, v_code.host_id, v_code.gpu_uuid,
            trim(p_runtime_label), now() + interval '12 hours')
    returning astra_ephemeral_worker_sessions.host_id,
              astra_ephemeral_worker_sessions.gpu_uuid,
              astra_ephemeral_worker_sessions.expires_at;
end;
$$;

create or replace function public.astra_worker_presence_heartbeat(
  p_session_token_hash text,
  p_session_nonce uuid
)
returns table(online_until timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_session_token_hash is null or p_session_token_hash !~ '^[0-9a-f]{64}$'
     or p_session_nonce is null then return; end if;
  return query
    update public.astra_ephemeral_worker_sessions s
       set last_heartbeat_at = now(),
           expires_at = least(s.created_at + interval '12 hours', now() + interval '90 seconds')
     where s.session_token_hash = p_session_token_hash
       and s.session_nonce = p_session_nonce
       and s.revoked_at is null
       and s.expires_at > now()
       and s.created_at + interval '12 hours' > now()
    returning s.expires_at;
end;
$$;

create or replace function public.astra_get_ephemeral_worker_presence(p_host_id text)
returns table(is_online boolean, last_heartbeat_at timestamptz)
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.astra_ephemeral_worker_sessions s
     where s.host_id = p_host_id and s.revoked_at is null
       and s.expires_at > now()
       and s.last_heartbeat_at > now() - interval '75 seconds'
  ),
  (select max(s.last_heartbeat_at) from public.astra_ephemeral_worker_sessions s
    where s.host_id = p_host_id and s.revoked_at is null);
$$;

revoke all on function public.astra_create_worker_enrollment_code(text,text,integer) from public, anon, authenticated;
revoke all on function public.astra_enroll_ephemeral_worker(text,text,uuid,text,text) from public, anon, authenticated;
revoke all on function public.astra_worker_presence_heartbeat(text,uuid) from public, anon, authenticated;
revoke all on function public.astra_get_ephemeral_worker_presence(text) from public, anon, authenticated;
grant execute on function public.astra_create_worker_enrollment_code(text,text,integer) to service_role;
grant execute on function public.astra_enroll_ephemeral_worker(text,text,uuid,text,text) to service_role;
grant execute on function public.astra_worker_presence_heartbeat(text,uuid) to service_role;
grant execute on function public.astra_get_ephemeral_worker_presence(text) to service_role;

comment on table public.astra_ephemeral_worker_sessions is
  'Ephemeral worker presence only. Sessions do not authorize queue claims, enable GPU devices, or approve model profiles.';
