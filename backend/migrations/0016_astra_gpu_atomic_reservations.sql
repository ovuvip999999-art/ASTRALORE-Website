-- ASTRA device-scoped reservation and atomic GPU/job claim.
-- This RPC is deliberately separate from the existing logical-slot claim RPC.
-- It remains unusable until an administrator enables a device and approves a
-- benchmarked model profile. No worker calls it yet; runtime integration is separate.

alter table public.astra_generation_jobs
  add column if not exists gpu_reservation_id uuid;

create table if not exists public.astra_gpu_reservations (
  id uuid primary key default gen_random_uuid(),
  gpu_device_id uuid not null references public.astra_gpu_devices(id) on delete restrict,
  job_id uuid not null references public.astra_generation_jobs(id) on delete restrict,
  worker_id text not null check (char_length(trim(worker_id)) between 1 and 100),
  lease_token uuid not null,
  lease_expires_at timestamptz not null,
  released_at timestamptz,
  release_reason text check (release_reason is null or release_reason in
    ('completed','failed','cancelled','lease_expired','admin_released')),
  created_at timestamptz not null default now()
);

create unique index if not exists astra_gpu_one_active_reservation_per_job_idx
  on public.astra_gpu_reservations(job_id)
  where released_at is null;
create unique index if not exists astra_gpu_one_active_reservation_per_device_idx
  on public.astra_gpu_reservations(gpu_device_id)
  where released_at is null;
create index if not exists astra_gpu_reservations_active_expiry_idx
  on public.astra_gpu_reservations(lease_expires_at)
  where released_at is null;

alter table public.astra_gpu_reservations enable row level security;
revoke all on public.astra_gpu_reservations from public, anon, authenticated, service_role;
-- Existing generation-job grants and RLS remain unchanged; this migration adds
-- no new direct table grants. Reservation access is only through fixed RPCs/triggers.

create or replace function public.astra_sync_gpu_reservation_from_job()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reason text;
begin
  if new.gpu_reservation_id is null then
    return new;
  end if;

  if new.status = 'running' and new.lease_token is not null
     and new.lease_expires_at is not null and new.lease_expires_at > now() then
    update public.astra_gpu_reservations
      set lease_expires_at = new.lease_expires_at
      where id = new.gpu_reservation_id and released_at is null;
    return new;
  end if;

  v_reason := case
    when (new.status = 'running' and new.lease_expires_at is not null and new.lease_expires_at <= now())
      or new.last_error_code = 'WORKER_LEASE_EXPIRED' then 'lease_expired'
    when new.status = 'succeeded' then 'completed'
    when new.status = 'cancelled' then 'cancelled'
    else 'failed'
  end;

  update public.astra_gpu_reservations
    set released_at = coalesce(released_at, now()),
        release_reason = coalesce(release_reason, v_reason)
    where id = new.gpu_reservation_id and released_at is null;

  if v_reason = 'lease_expired' then
    update public.astra_gpu_devices d
      set quarantined_until = greatest(coalesce(d.quarantined_until, now()), now() + interval '2 minutes'),
          updated_at = now()
      from public.astra_gpu_reservations r
      where r.id = new.gpu_reservation_id
        and d.id = r.gpu_device_id;
  end if;
  return new;
end;
$$;

drop trigger if exists astra_generation_job_gpu_reservation_sync on public.astra_generation_jobs;
create trigger astra_generation_job_gpu_reservation_sync
after update of status, lease_token, lease_expires_at, gpu_reservation_id
on public.astra_generation_jobs
for each row execute function public.astra_sync_gpu_reservation_from_job();

create or replace function public.astra_claim_generation_job_on_gpu(
  p_worker_id text,
  p_request_origin text,
  p_host_id text,
  p_gpu_uuid text,
  p_lease_seconds integer default 120
)
returns setof public.astra_generation_jobs
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_device public.astra_gpu_devices;
  v_profile public.astra_model_resource_profiles;
  v_job public.astra_generation_jobs;
  v_global_slots integer;
  v_public_slots integer;
  v_running_total integer;
  v_running_public integer;
  v_required_vram integer;
  v_reservation_id uuid;
begin
  if p_worker_id is null or char_length(trim(p_worker_id)) not between 1 and 100
     or p_request_origin is null or p_request_origin not in ('internal','public')
     or p_host_id is null or char_length(trim(p_host_id)) not between 1 and 128
     or p_gpu_uuid is null or p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}$'
     or p_lease_seconds is null or p_lease_seconds not between 30 and 600 then
    raise exception 'Invalid GPU claim parameters' using errcode = '22023';
  end if;

  -- Match the existing global fairness lock so legacy and GPU-aware claims
  -- cannot independently oversubscribe the logical worker capacity.
  perform pg_advisory_xact_lock(0, 10011);

  update public.astra_generation_jobs
    set status = case
          when cancel_requested then 'cancelled'
          when attempts >= max_attempts then 'failed'
          else 'queued'
        end,
        error_code = case when attempts >= max_attempts and not cancel_requested
                          then 'WORKER_LEASE_EXPIRED' else null end,
        last_error_code = case when cancel_requested then last_error_code
                               else 'WORKER_LEASE_EXPIRED' end,
        completed_at = case when cancel_requested or attempts >= max_attempts then now() else null end,
        available_at = case when cancel_requested or attempts >= max_attempts
                            then available_at else now() + interval '5 seconds' end,
        lease_owner = null, lease_token = null, lease_expires_at = null,
        updated_at = now()
    where status = 'running' and lease_expires_at < now();

  select global_slots, public_slots into v_global_slots, v_public_slots
    from public.astra_worker_capacity where singleton = true for share;
  if not found then
    raise exception 'Worker capacity configuration is unavailable' using errcode = '55000';
  end if;

  select count(*)::integer,
         count(*) filter (where request_origin = 'public')::integer
    into v_running_total, v_running_public
    from public.astra_generation_jobs where status = 'running';

  if v_running_total >= v_global_slots
     or (p_request_origin = 'public' and v_running_public >= v_public_slots) then
    return;
  end if;

  -- Serializes all claim attempts targeting this physical device.
  select * into v_device
    from public.astra_gpu_devices
    where host_id = trim(p_host_id) and gpu_uuid = p_gpu_uuid
    for update;
  if not found or not v_device.enabled
     or v_device.observed_at < now() - interval '30 seconds'
     or v_device.observed_at > now() + interval '5 seconds'
     or (v_device.quarantined_until is not null and v_device.quarantined_until > now()) then
    return;
  end if;

  if exists (
    select 1 from public.astra_gpu_reservations
    where gpu_device_id = v_device.id and released_at is null
  ) then
    return;
  end if;

  -- Require exact model revision, GPU model and driver benchmark match. Profiles
  -- are unusable unless an administrator has reviewed and enabled them.
  select p.* into v_profile
    from public.astra_model_resource_profiles p
    join public.astra_generation_jobs j
      on j.model_id = p.model_id
     and j.request->>'model_revision' = p.model_revision
     and j.request->>'runtime_image_digest' = p.runtime_image_digest
    where p.owner_reviewed = true and p.enabled = true
      and p.benchmark_gpu_model = v_device.model_name
      and p.benchmark_driver_version = v_device.driver_version
      and j.status = 'queued'
      and j.request_origin = p_request_origin
      and j.cancel_requested = false
      and j.available_at <= now()
      and j.attempts < j.max_attempts
    order by j.available_at, j.created_at, p.created_at
    limit 1;
  if not found then
    return;
  end if;

  v_required_vram := greatest(
    v_profile.minimum_vram_mb,
    v_profile.measured_peak_vram_mb + v_profile.safety_headroom_mb
  );
  if v_device.free_vram_mb < v_required_vram then
    return;
  end if;

  select j.* into v_job
    from public.astra_generation_jobs j
    where j.status = 'queued'
      and j.request_origin = p_request_origin
      and j.cancel_requested = false
      and j.available_at <= now()
      and j.attempts < j.max_attempts
      and j.model_id = v_profile.model_id
      and j.request->>'model_revision' = v_profile.model_revision
    order by j.available_at, j.created_at
    limit 1
    for update skip locked;
  if not found then
    return;
  end if;

  update public.astra_generation_jobs
    set status = 'running',
        attempts = attempts + 1,
        lease_owner = trim(p_worker_id),
        lease_token = gen_random_uuid(),
        lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        heartbeat_at = now(),
        updated_at = now()
    where id = v_job.id
    returning * into v_job;

  insert into public.astra_gpu_reservations
    (gpu_device_id, job_id, worker_id, lease_token, lease_expires_at)
  values
    (v_device.id, v_job.id, trim(p_worker_id), v_job.lease_token, v_job.lease_expires_at)
  returning id into v_reservation_id;

  update public.astra_generation_jobs
    set gpu_reservation_id = v_reservation_id
    where id = v_job.id
    returning * into v_job;

  return next v_job;
end;
$$;

revoke all on function public.astra_claim_generation_job_on_gpu(text,text,text,text,integer) from public, anon, authenticated;
grant execute on function public.astra_claim_generation_job_on_gpu(text,text,text,text,integer) to service_role;

comment on table public.astra_gpu_reservations is
  'Private device-scoped GPU reservations. A partial unique index enforces at most one active generation per physical GPU.';
comment on function public.astra_claim_generation_job_on_gpu(text,text,text,text,integer) is
  'Atomically checks capacity, reserves one enabled physical GPU and claims one compatible job. Requires a fresh inventory observation and owner-reviewed benchmark profile.';
