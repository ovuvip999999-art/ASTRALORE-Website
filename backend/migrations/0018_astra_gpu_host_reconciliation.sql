-- Trusted host reconciliation: a quarantined GPU is released only after
-- the host agent has inspected every Docker container carrying each expired
-- reservation label and confirmed none is running.

alter table public.astra_gpu_reservations
  add column if not exists sandbox_stopped_at timestamptz;

create or replace function public.astra_list_gpu_reconciliation_candidates(
  p_host_id text
)
returns table(reservation_id uuid, gpu_uuid text, job_id uuid)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_host_id is null or char_length(trim(p_host_id)) not between 1 and 128 then
    raise exception 'Invalid GPU host identity' using errcode = '22023';
  end if;

  return query
    select r.id, d.gpu_uuid, r.job_id
    from public.astra_gpu_reservations r
    join public.astra_gpu_devices d on d.id = r.gpu_device_id
    where d.host_id = trim(p_host_id)
      and d.quarantined_until = 'infinity'::timestamptz
      and r.released_at is not null
      and r.release_reason = 'lease_expired'
      and r.sandbox_stopped_at is null
    order by r.created_at;
end;
$$;

create or replace function public.astra_confirm_gpu_sandbox_stopped(
  p_host_id text,
  p_gpu_uuid text,
  p_reservation_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_device_id uuid;
begin
  if p_host_id is null or char_length(trim(p_host_id)) not between 1 and 128
     or p_gpu_uuid is null or p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}$'
     or p_reservation_id is null then
    raise exception 'Invalid GPU reconciliation identity' using errcode = '22023';
  end if;

  update public.astra_gpu_reservations r
    set sandbox_stopped_at = coalesce(r.sandbox_stopped_at, now())
    from public.astra_gpu_devices d
    where r.id = p_reservation_id
      and r.gpu_device_id = d.id
      and d.host_id = trim(p_host_id)
      and d.gpu_uuid = p_gpu_uuid
      and d.quarantined_until = 'infinity'::timestamptz
      and r.released_at is not null
      and r.release_reason = 'lease_expired'
    returning r.gpu_device_id into v_device_id;

  if v_device_id is null then
    return false;
  end if;

  if not exists (
    select 1 from public.astra_gpu_reservations r
    where r.gpu_device_id = v_device_id
      and r.released_at is not null
      and r.release_reason = 'lease_expired'
      and r.sandbox_stopped_at is null
  ) and not exists (
    select 1 from public.astra_gpu_reservations r
    where r.gpu_device_id = v_device_id and r.released_at is null
  ) then
    update public.astra_gpu_devices
      set quarantined_until = null, updated_at = now()
      where id = v_device_id;
  end if;

  return true;
end;
$$;

revoke all on function public.astra_list_gpu_reconciliation_candidates(text)
  from public, anon, authenticated;
revoke all on function public.astra_confirm_gpu_sandbox_stopped(text,text,uuid)
  from public, anon, authenticated;
grant execute on function public.astra_list_gpu_reconciliation_candidates(text) to service_role;
grant execute on function public.astra_confirm_gpu_sandbox_stopped(text,text,uuid) to service_role;

comment on function public.astra_confirm_gpu_sandbox_stopped(text,text,uuid) is
  'Records host-agent confirmation for one expired reservation. Clears device quarantine only after every expired reservation has been confirmed stopped and no active reservation remains.';

-- Re-declare the atomic claim RPC with exact modality + runtime digest matching
-- in both profile selection and final job selection; never reserve a different
-- execution artifact than the benchmark profile approved.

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
     and j.modality = p.modality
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
      and j.request->>'runtime_image_digest' = v_profile.runtime_image_digest
      and j.modality = v_profile.modality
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


grant execute on function public.astra_claim_generation_job_on_gpu(text,text,text,text,integer) to service_role;
