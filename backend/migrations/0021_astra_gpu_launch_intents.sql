-- Durable GPU launch intent. A lease reaper must never release a device
-- while a worker may still cross the Docker launch boundary.
alter table public.astra_gpu_reservations
  add column if not exists launch_state text not null default 'not_started',
  add column if not exists launch_intent_nonce uuid,
  add column if not exists launch_intent_expires_at timestamptz,
  add column if not exists container_id text,
  add column if not exists launch_state_updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.astra_gpu_reservations'::regclass
      and conname = 'astra_gpu_reservations_launch_state_check'
  ) then
    alter table public.astra_gpu_reservations
      add constraint astra_gpu_reservations_launch_state_check
      check (
        launch_state in ('not_started','launch_pending','container_running','stopped','revoked')
        and (
          (launch_state = 'not_started'
            and launch_intent_nonce is null
            and launch_intent_expires_at is null
            and container_id is null)
          or
          (launch_state = 'launch_pending'
            and launch_intent_nonce is not null
            and launch_intent_expires_at is not null
            and container_id is null)
          or
          (launch_state = 'container_running'
            and launch_intent_nonce is not null
            and launch_intent_expires_at is not null
            and container_id is not null
            and container_id ~ '^[a-f0-9]{12,64}$')
          or
          (launch_state = 'stopped'
            and launch_intent_nonce is not null
            and launch_intent_expires_at is null
            and container_id is not null)
          or
          (launch_state = 'revoked'
            and launch_intent_nonce is not null
            and launch_intent_expires_at is null)
        )
      );
  end if;
end
$$;

create index if not exists astra_gpu_launch_intent_expiry_idx
  on public.astra_gpu_reservations(gpu_device_id, launch_intent_expires_at)
  where launch_state in ('launch_pending','container_running');

-- A live launch intent blocks every job-state transition that would otherwise
-- release its reservation. Raising aborts the whole reaper/cancellation
-- transaction; it cannot leave the job requeued with a still-held GPU.
create or replace function public.astra_sync_gpu_reservation_from_job()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reason text;
  v_launch_state text;
begin
  if new.gpu_reservation_id is null then
    return new;
  end if;

  select launch_state into v_launch_state
    from public.astra_gpu_reservations
    where id = new.gpu_reservation_id;

  if v_launch_state in ('launch_pending','container_running') then
    if new.status <> 'running'
       or new.lease_token is null
       or new.lease_expires_at is null
       or new.lease_expires_at <= now() then
      raise exception 'GPU launch intent requires host reconciliation'
        using errcode = '55000';
    end if;
    update public.astra_gpu_reservations
      set lease_expires_at = new.lease_expires_at
      where id = new.gpu_reservation_id and released_at is null;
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
      set quarantined_until = 'infinity'::timestamptz,
          updated_at = now()
      from public.astra_gpu_reservations r
      where r.id = new.gpu_reservation_id
        and d.id = r.gpu_device_id;
  end if;
  return new;
end;
$$;

create or replace function public.astra_begin_gpu_launch_intent(
  p_job_id uuid,
  p_lease_token uuid,
  p_reservation_id uuid,
  p_worker_id text,
  p_host_id text,
  p_gpu_uuid text
)
returns table(launch_intent_nonce uuid, launch_intent_expires_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job public.astra_generation_jobs;
  v_reservation public.astra_gpu_reservations;
  v_device public.astra_gpu_devices;
  v_nonce uuid;
  v_expires timestamptz;
begin
  if p_job_id is null or p_lease_token is null or p_reservation_id is null
     or p_worker_id is null or char_length(trim(p_worker_id)) not between 1 and 100
     or p_host_id is null or char_length(trim(p_host_id)) not between 1 and 128
     or p_gpu_uuid is null or p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}$' then
    raise exception 'Invalid GPU launch intent identity' using errcode = '22023';
  end if;

  select * into v_job from public.astra_generation_jobs
    where id = p_job_id for update;
  if not found or v_job.status <> 'running'
     or v_job.lease_token <> p_lease_token
     or v_job.lease_expires_at <= now()
     or v_job.cancel_requested
     or v_job.gpu_reservation_id <> p_reservation_id then
    raise exception 'GPU job lease is not eligible for launch' using errcode = '55000';
  end if;

  select * into v_reservation from public.astra_gpu_reservations
    where id = p_reservation_id for update;
  if not found or v_reservation.job_id <> p_job_id
     or v_reservation.worker_id <> trim(p_worker_id)
     or v_reservation.lease_token <> p_lease_token
     or v_reservation.released_at is not null then
    raise exception 'GPU reservation is not eligible for launch' using errcode = '55000';
  end if;

  select * into v_device from public.astra_gpu_devices
    where id = v_reservation.gpu_device_id for update;
  if not found or v_device.host_id <> trim(p_host_id)
     or v_device.gpu_uuid <> p_gpu_uuid then
    raise exception 'GPU launch host identity does not match reservation' using errcode = '55000';
  end if;

  if v_reservation.launch_state in ('launch_pending','container_running') then
    if v_reservation.launch_intent_expires_at <= now() then
      raise exception 'Existing GPU launch intent has expired and requires reconciliation'
        using errcode = '55000';
    end if;
    return query select v_reservation.launch_intent_nonce,
                        v_reservation.launch_intent_expires_at;
    return;
  end if;

  if v_reservation.launch_state <> 'not_started' then
    raise exception 'GPU launch intent cannot be restarted from its current state'
      using errcode = '55000';
  end if;

  v_nonce := gen_random_uuid();
  v_expires := now() + interval '90 seconds';
  update public.astra_gpu_reservations
    set launch_state = 'launch_pending',
        launch_intent_nonce = v_nonce,
        launch_intent_expires_at = v_expires,
        container_id = null,
        launch_state_updated_at = now()
    where id = p_reservation_id;

  return query select v_nonce, v_expires;
end;
$$;

create or replace function public.astra_mark_gpu_container_running(
  p_job_id uuid,
  p_lease_token uuid,
  p_reservation_id uuid,
  p_launch_intent_nonce uuid,
  p_container_id text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job public.astra_generation_jobs;
  v_reservation public.astra_gpu_reservations;
begin
  if p_job_id is null or p_lease_token is null or p_reservation_id is null
     or p_launch_intent_nonce is null
     or p_container_id is null or p_container_id !~ '^[a-f0-9]{12,64}$' then
    raise exception 'Invalid GPU container launch identity' using errcode = '22023';
  end if;

  select * into v_job from public.astra_generation_jobs
    where id = p_job_id for update;
  select * into v_reservation from public.astra_gpu_reservations
    where id = p_reservation_id for update;

  if not found or v_job.id is null or v_job.gpu_reservation_id <> p_reservation_id
     or v_job.status <> 'running' or v_job.lease_token <> p_lease_token
     or v_job.lease_expires_at <= now() or v_job.cancel_requested
     or v_reservation.job_id <> p_job_id
     or v_reservation.lease_token <> p_lease_token
     or v_reservation.released_at is not null
     or v_reservation.launch_intent_nonce <> p_launch_intent_nonce then
    return false;
  end if;

  if v_reservation.launch_state = 'container_running' then
    return v_reservation.container_id = p_container_id;
  end if;
  if v_reservation.launch_state <> 'launch_pending'
     or v_reservation.launch_intent_expires_at <= now() then
    return false;
  end if;

  update public.astra_gpu_reservations
    set launch_state = 'container_running',
        container_id = p_container_id,
        launch_state_updated_at = now()
    where id = p_reservation_id;
  return true;
end;
$$;

-- Called only after Docker has acknowledged removal of the exact container.
create or replace function public.astra_mark_gpu_container_stopped(
  p_job_id uuid,
  p_lease_token uuid,
  p_reservation_id uuid,
  p_launch_intent_nonce uuid,
  p_container_id text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reservation public.astra_gpu_reservations;
begin
  if p_job_id is null or p_lease_token is null or p_reservation_id is null
     or p_launch_intent_nonce is null
     or p_container_id is null or p_container_id !~ '^[a-f0-9]{12,64}$' then
    raise exception 'Invalid GPU stopped-container identity' using errcode = '22023';
  end if;

  select * into v_reservation from public.astra_gpu_reservations
    where id = p_reservation_id for update;
  if not found or v_reservation.job_id <> p_job_id
     or v_reservation.lease_token <> p_lease_token
     or v_reservation.launch_intent_nonce <> p_launch_intent_nonce then
    return false;
  end if;
  if v_reservation.launch_state = 'stopped' then
    return v_reservation.container_id = p_container_id;
  end if;
  if v_reservation.launch_state <> 'container_running'
     or v_reservation.container_id <> p_container_id then
    return false;
  end if;

  update public.astra_gpu_reservations
    set launch_state = 'stopped',
        launch_intent_expires_at = null,
        launch_state_updated_at = now()
    where id = p_reservation_id;
  return true;
end;
$$;

-- A worker may abort only its own pending intent after it has proved that
-- Docker removed the named sandbox while still holding the shared host lock.
create or replace function public.astra_abort_gpu_launch_intent(
  p_job_id uuid,
  p_lease_token uuid,
  p_reservation_id uuid,
  p_launch_intent_nonce uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $abort_intent$
declare
  v_job public.astra_generation_jobs;
  v_reservation public.astra_gpu_reservations;
begin
  if p_job_id is null or p_lease_token is null or p_reservation_id is null
     or p_launch_intent_nonce is null then
    raise exception 'Invalid GPU launch abort identity' using errcode = '22023';
  end if;

  select * into v_job from public.astra_generation_jobs
    where id = p_job_id for update;
  select * into v_reservation from public.astra_gpu_reservations
    where id = p_reservation_id for update;

  if not found or v_job.id is null
     or v_job.gpu_reservation_id <> p_reservation_id
     or v_reservation.job_id <> p_job_id
     or v_reservation.lease_token <> p_lease_token
     or v_reservation.launch_intent_nonce <> p_launch_intent_nonce then
    return false;
  end if;

  -- A retry after an HTTP timeout must recognize the exact committed abort.
  if v_reservation.launch_state = 'revoked'
     and v_reservation.released_at is not null
     and v_job.status in ('queued','failed','cancelled')
     and v_job.lease_token is null then
    return true;
  end if;

  if v_job.status <> 'running' or v_job.lease_token <> p_lease_token
     or v_reservation.released_at is not null
     or v_reservation.launch_state <> 'launch_pending'
     or v_reservation.container_id is not null then
    return false;
  end if;

  update public.astra_gpu_reservations
    set launch_state = 'revoked',
        launch_intent_expires_at = null,
        launch_state_updated_at = now()
    where id = p_reservation_id;

  -- The caller reaches this RPC only after Docker removal was acknowledged
  -- while holding the shared host lock. Release and requeue atomically so a
  -- lost HTTP response cannot leave a revoked reservation heartbeating forever.
  update public.astra_generation_jobs
    set status = case
          when cancel_requested then 'cancelled'
          when attempts >= max_attempts then 'failed'
          else 'queued'
        end,
        error_code = case
          when attempts >= max_attempts and not cancel_requested
            then 'GPU_LAUNCH_ABORTED'
          else null
        end,
        last_error_code = 'GPU_LAUNCH_ABORTED',
        completed_at = case when cancel_requested or attempts >= max_attempts then now() else null end,
        available_at = case
          when cancel_requested or attempts >= max_attempts then available_at
          else now() + interval '5 seconds'
        end,
        lease_owner = null, lease_token = null, lease_expires_at = null,
        updated_at = now()
    where id = p_job_id;
  return true;
end;
$abort_intent$;

create or replace function public.astra_list_gpu_launch_intent_candidates(
  p_host_id text
)
returns table(reservation_id uuid, gpu_uuid text, job_id uuid,
              launch_state text, launch_intent_nonce uuid,
              launch_intent_expires_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_host_id is null or char_length(trim(p_host_id)) not between 1 and 128 then
    raise exception 'Invalid GPU host identity' using errcode = '22023';
  end if;
  return query
    select r.id, d.gpu_uuid, r.job_id, r.launch_state,
           r.launch_intent_nonce, r.launch_intent_expires_at
    from public.astra_gpu_reservations r
    join public.astra_gpu_devices d on d.id = r.gpu_device_id
    join public.astra_generation_jobs j on j.id = r.job_id
    where d.host_id = trim(p_host_id)
      and (d.quarantined_until is null or d.quarantined_until = 'infinity'::timestamptz)
      and r.released_at is null
      and r.launch_state in ('launch_pending','container_running')
      and (r.launch_intent_expires_at <= now() or j.lease_expires_at <= now())
    order by r.created_at;
end;
$$;

-- The host agent calls this only while holding the shared host lock and after
-- inspecting every reservation-labelled Docker container, including stopped.
create or replace function public.astra_revoke_abandoned_gpu_launch_intent(
  p_host_id text,
  p_gpu_uuid text,
  p_reservation_id uuid,
  p_launch_intent_nonce uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job public.astra_generation_jobs;
  v_reservation public.astra_gpu_reservations;
  v_device public.astra_gpu_devices;
  v_lease_expired boolean;
  v_confirmed_device_id uuid;
begin
  if p_host_id is null or char_length(trim(p_host_id)) not between 1 and 128
     or p_gpu_uuid is null or p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}$'
     or p_reservation_id is null or p_launch_intent_nonce is null then
    raise exception 'Invalid GPU launch revocation identity' using errcode = '22023';
  end if;

  select j.* into v_job
    from public.astra_generation_jobs j
    join public.astra_gpu_reservations r on r.job_id = j.id
    where r.id = p_reservation_id for update of j;
  select * into v_reservation from public.astra_gpu_reservations
    where id = p_reservation_id for update;
  if not found then
    return false;
  end if;
  select * into v_device from public.astra_gpu_devices
    where id = v_reservation.gpu_device_id for update;

  if v_job.id is null or v_job.status <> 'running'
     or v_job.gpu_reservation_id <> p_reservation_id
     or v_reservation.launch_state not in ('launch_pending','container_running')
     or v_reservation.launch_intent_nonce <> p_launch_intent_nonce
     or v_reservation.lease_token <> v_job.lease_token
     or v_device.id is null
     or v_device.host_id <> trim(p_host_id)
     or v_device.gpu_uuid <> p_gpu_uuid
     or v_reservation.released_at is not null
     or (v_reservation.launch_intent_expires_at > now()
         and v_job.lease_expires_at > now()) then
    return false;
  end if;

  v_lease_expired := v_job.lease_expires_at <= now();
  update public.astra_gpu_reservations
    set launch_state = 'revoked',
        launch_intent_expires_at = null,
        launch_state_updated_at = now()
    where id = p_reservation_id;

  if v_job.status = 'running' then
    update public.astra_generation_jobs
      set status = case
            when cancel_requested then 'cancelled'
            when attempts >= max_attempts then 'failed'
            else 'queued'
          end,
          error_code = case when attempts >= max_attempts and not cancel_requested
                            then 'GPU_LAUNCH_INTENT_EXPIRED' else null end,
          last_error_code = case when v_lease_expired then 'WORKER_LEASE_EXPIRED'
                                 else 'GPU_LAUNCH_INTENT_EXPIRED' end,
          completed_at = case when cancel_requested or attempts >= max_attempts then now() else null end,
          available_at = case when cancel_requested or attempts >= max_attempts
                              then available_at else now() + interval '5 seconds' end,
          lease_owner = null, lease_token = null, lease_expires_at = null,
          updated_at = now()
      where id = v_job.id;
  end if;

  -- The Docker scan happened under the shared host lock. If the lease expired,
  -- consume that proof in this same transaction so a just-expired lease cannot
  -- leave the GPU quarantined because the API response raced the clock.
  if v_lease_expired then
    update public.astra_gpu_reservations
      set sandbox_stopped_at = coalesce(sandbox_stopped_at, now())
      where id = p_reservation_id
        and released_at is not null
        and release_reason = 'lease_expired'
      returning gpu_device_id into v_confirmed_device_id;

    if v_confirmed_device_id is null then
      return false;
    end if;

    if not exists (
      select 1 from public.astra_gpu_reservations r
      where r.gpu_device_id = v_confirmed_device_id
        and r.released_at is not null
        and r.release_reason = 'lease_expired'
        and r.sandbox_stopped_at is null
    ) and not exists (
      select 1 from public.astra_gpu_reservations r
      where r.gpu_device_id = v_confirmed_device_id and r.released_at is null
    ) then
      update public.astra_gpu_devices
        set quarantined_until = null, updated_at = now()
        where id = v_confirmed_device_id;
    end if;
  end if;
  return true;
end;
$$;

-- Preserve compatibility for reservations created before launch intents:
-- not_started is safe to confirm only when the old lease-expiry release path
-- has already quarantined the device.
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
      and r.launch_state in ('not_started','stopped','revoked')
      and not (r.launch_state = 'stopped' and r.container_id is null)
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

-- Keep expired-launch reservations out of the claim-time lease reaper.
-- The host agent must revoke the exact intent after inspecting Docker first;
-- one expired launch must not abort unrelated GPU claims on the same control plane.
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
as $gpu_claim$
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

  perform pg_advisory_xact_lock(0, 10011);

  update public.astra_generation_jobs j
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
    where j.status = 'running' and j.lease_expires_at < now()
      and not exists (
        select 1 from public.astra_gpu_reservations r
        where r.job_id = j.id and r.released_at is null
          and r.launch_state in ('launch_pending','container_running')
      );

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
$gpu_claim$;

revoke all on function public.astra_claim_generation_job_on_gpu(text,text,text,text,integer)
  from public, anon, authenticated;
grant execute on function public.astra_claim_generation_job_on_gpu(text,text,text,text,integer)
  to service_role;

revoke all on function public.astra_begin_gpu_launch_intent(uuid,uuid,uuid,text,text,text)
  from public, anon, authenticated;
revoke all on function public.astra_mark_gpu_container_running(uuid,uuid,uuid,uuid,text)
  from public, anon, authenticated;
revoke all on function public.astra_mark_gpu_container_stopped(uuid,uuid,uuid,uuid,text)
  from public, anon, authenticated;
revoke all on function public.astra_abort_gpu_launch_intent(uuid,uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.astra_list_gpu_launch_intent_candidates(text)
  from public, anon, authenticated;
revoke all on function public.astra_revoke_abandoned_gpu_launch_intent(text,text,uuid,uuid)
  from public, anon, authenticated;
revoke all on function public.astra_confirm_gpu_sandbox_stopped(text,text,uuid)
  from public, anon, authenticated;
grant execute on function public.astra_begin_gpu_launch_intent(uuid,uuid,uuid,text,text,text) to service_role;
grant execute on function public.astra_mark_gpu_container_running(uuid,uuid,uuid,uuid,text) to service_role;
grant execute on function public.astra_mark_gpu_container_stopped(uuid,uuid,uuid,uuid,text) to service_role;
grant execute on function public.astra_abort_gpu_launch_intent(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.astra_list_gpu_launch_intent_candidates(text) to service_role;
grant execute on function public.astra_revoke_abandoned_gpu_launch_intent(text,text,uuid,uuid) to service_role;
grant execute on function public.astra_confirm_gpu_sandbox_stopped(text,text,uuid) to service_role;

comment on table public.astra_gpu_reservations is
  'Private GPU reservations with durable launch-intent fencing. Active launch intents block lease-expiry release until host reconciliation proves no container is running.';
