-- Supabase installs pgcrypto in the `extensions` schema.
-- Qualify both cryptographic calls explicitly: SECURITY DEFINER functions below
-- use a restricted search_path that intentionally excludes extensions.
-- Replaces the already-deployed 0024/0025 definitions without rewriting history.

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
     or p_gpu_uuid is null or p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}$'
     or p_ttl_seconds is null or p_ttl_seconds not between 60 and 1800 then
    raise exception 'Invalid worker enrollment request' using errcode = '22023';
  end if;

  perform 1
    from public.astra_gpu_devices d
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

  v_code := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.astra_worker_enrollment_codes
    (code_hash, host_id, gpu_uuid, expires_at)
  values
    (encode(extensions.digest(v_code, 'sha256'), 'hex'),
     trim(p_host_id), p_gpu_uuid, now() + make_interval(secs => p_ttl_seconds));
  return v_code;
end;
$$;

revoke all on function public.astra_create_worker_enrollment_code(text,text,integer)
  from public, anon, authenticated;
grant execute on function public.astra_create_worker_enrollment_code(text,text,integer)
  to service_role;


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
as $func$
declare
  v_code text;
begin
  if p_host_id is null or char_length(trim(p_host_id)) not between 1 and 128
     or p_gpu_uuid is null or p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}$'
     or p_ttl_seconds is null or p_ttl_seconds not between 60 and 1800
     or p_request_origin is null or p_request_origin not in ('internal', 'public') then
    raise exception 'Invalid worker enrollment request' using errcode = '22023';
  end if;

  perform 1
    from public.astra_gpu_devices d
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

  v_code := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.astra_worker_enrollment_codes
    (code_hash, host_id, gpu_uuid, expires_at, request_origin)
  values
    (encode(extensions.digest(v_code, 'sha256'), 'hex'),
     trim(p_host_id), p_gpu_uuid,
     now() + make_interval(secs => p_ttl_seconds), p_request_origin);
  return v_code;
end;
$func$;

revoke all on function public.astra_create_worker_enrollment_code(text,text,integer,text)
  from public, anon, authenticated;
grant execute on function public.astra_create_worker_enrollment_code(text,text,integer,text)
  to service_role;

comment on function public.astra_create_worker_enrollment_code(text,text,integer,text) is
  'Issues a one-time, short-lived enrollment code bound to a freshly observed owner-approved GPU and fixed queue origin; pgcrypto calls are explicitly qualified in extensions.';
