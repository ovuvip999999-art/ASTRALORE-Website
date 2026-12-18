-- ASTRA GPU inventory and model resource evidence registry.
-- This migration adds private metadata only. It does NOT change the worker claim
-- RPC, reserve a GPU, enable inference, or approve any model profile.

create table if not exists public.astra_gpu_devices (
  id uuid primary key default gen_random_uuid(),
  host_id text not null check (char_length(host_id) between 1 and 128),
  gpu_uuid text not null check (gpu_uuid ~ '^GPU-[A-Fa-f0-9-]{16,80}$'),
  model_name text not null check (char_length(trim(model_name)) between 1 and 128),
  total_vram_mb integer not null check (total_vram_mb between 1024 and 1048576),
  free_vram_mb integer not null check (free_vram_mb between 0 and total_vram_mb),
  driver_version text not null check (char_length(trim(driver_version)) between 1 and 64),
  observed_at timestamptz not null,
  quarantined_until timestamptz,
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint astra_gpu_devices_host_uuid_unique unique (host_id, gpu_uuid)
);

create index if not exists astra_gpu_devices_freshness_idx
  on public.astra_gpu_devices (observed_at desc)
  where enabled = true;

create table if not exists public.astra_model_resource_profiles (
  id uuid primary key default gen_random_uuid(),
  model_id text not null check (char_length(model_id) between 1 and 128),
  model_revision text not null check (
    model_revision ~ '^[0-9a-f]{40}$'
    or model_revision ~ '^sha256:[0-9a-f]{64}$'
  ),
  runtime_image_digest text not null check (
    runtime_image_digest ~ '^[A-Za-z0-9._/-]+@sha256:[0-9a-f]{64}$'
  ),
  modality text not null check (modality in ('image', 'video')),
  minimum_vram_mb integer not null check (minimum_vram_mb between 1024 and 131072),
  safety_headroom_mb integer not null check (safety_headroom_mb between 512 and 65536),
  measured_peak_vram_mb integer not null check (measured_peak_vram_mb between 1024 and 131072),
  benchmark_sample_count integer not null check (benchmark_sample_count between 3 and 10000),
  benchmark_gpu_model text not null check (char_length(trim(benchmark_gpu_model)) between 1 and 128),
  benchmark_driver_version text not null check (char_length(trim(benchmark_driver_version)) between 1 and 64),
  benchmark_settings_sha256 text not null check (benchmark_settings_sha256 ~ '^[0-9a-f]{64}$'),
  measured_at timestamptz not null,
  owner_reviewed boolean not null default false,
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint astra_model_resource_profile_identity_unique
    unique (model_id, model_revision, runtime_image_digest)
);

create index if not exists astra_model_resource_profiles_model_idx
  on public.astra_model_resource_profiles (model_id, enabled, owner_reviewed);

alter table public.astra_gpu_devices enable row level security;
alter table public.astra_model_resource_profiles enable row level security;
revoke all on public.astra_gpu_devices from public, anon, authenticated, service_role;
revoke all on public.astra_model_resource_profiles from public, anon, authenticated, service_role;

-- Only the private service role can publish host observations. Observations are
-- timestamp-monotonic; stale updates cannot overwrite a newer heartbeat.
create or replace function public.astra_record_gpu_observation(
  p_host_id text,
  p_gpu_uuid text,
  p_model_name text,
  p_total_vram_mb integer,
  p_free_vram_mb integer,
  p_driver_version text,
  p_observed_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if p_host_id is null or char_length(trim(p_host_id)) not between 1 and 128
     or p_gpu_uuid is null or p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}$'
     or p_model_name is null or char_length(trim(p_model_name)) not between 1 and 128
     or p_total_vram_mb is null or p_total_vram_mb not between 1024 and 1048576
     or p_free_vram_mb is null or p_free_vram_mb not between 0 and p_total_vram_mb
     or p_driver_version is null or char_length(trim(p_driver_version)) not between 1 and 64
     or p_observed_at is null or p_observed_at > now() + interval '5 seconds'
     or p_observed_at < now() - interval '2 minutes' then
    raise exception 'Invalid or stale GPU observation' using errcode = '22023';
  end if;

  insert into public.astra_gpu_devices
    (host_id, gpu_uuid, model_name, total_vram_mb, free_vram_mb, driver_version, observed_at)
  values
    (trim(p_host_id), p_gpu_uuid, trim(p_model_name), p_total_vram_mb,
     p_free_vram_mb, trim(p_driver_version), p_observed_at)
  on conflict (host_id, gpu_uuid) do update
    set model_name = excluded.model_name,
        total_vram_mb = excluded.total_vram_mb,
        free_vram_mb = excluded.free_vram_mb,
        driver_version = excluded.driver_version,
        observed_at = excluded.observed_at,
        updated_at = now()
    where public.astra_gpu_devices.observed_at < excluded.observed_at
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.astra_gpu_devices
    where host_id = trim(p_host_id) and gpu_uuid = p_gpu_uuid;
  end if;
  return v_id;
end;
$$;

-- Benchmark evidence can be recorded, but this API deliberately cannot set
-- owner_reviewed or enabled. Those remain false until an adult project owner
-- reviews the exact model/runtime terms and evidence outside this RPC.
create or replace function public.astra_record_model_resource_profile(
  p_model_id text,
  p_model_revision text,
  p_runtime_image_digest text,
  p_modality text,
  p_minimum_vram_mb integer,
  p_safety_headroom_mb integer,
  p_measured_peak_vram_mb integer,
  p_benchmark_sample_count integer,
  p_benchmark_gpu_model text,
  p_benchmark_driver_version text,
  p_benchmark_settings_sha256 text,
  p_measured_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if p_model_id is null or char_length(trim(p_model_id)) not between 1 and 128
     or p_model_revision is null or not (
       p_model_revision ~ '^[0-9a-f]{40}$'
       or p_model_revision ~ '^sha256:[0-9a-f]{64}$'
     )
     or p_runtime_image_digest is null
     or p_runtime_image_digest !~ '^[A-Za-z0-9._/-]+@sha256:[0-9a-f]{64}$'
     or p_modality is null or p_modality not in ('image', 'video')
     or p_minimum_vram_mb is null or p_minimum_vram_mb not between 1024 and 131072
     or p_safety_headroom_mb is null or p_safety_headroom_mb not between 512 and 65536
     or p_measured_peak_vram_mb is null or p_measured_peak_vram_mb not between 1024 and 131072
     or p_benchmark_sample_count is null or p_benchmark_sample_count not between 3 and 10000
     or p_benchmark_gpu_model is null or char_length(trim(p_benchmark_gpu_model)) not between 1 and 128
     or p_benchmark_driver_version is null or char_length(trim(p_benchmark_driver_version)) not between 1 and 64
     or p_benchmark_settings_sha256 is null or p_benchmark_settings_sha256 !~ '^[0-9a-f]{64}$'
     or p_measured_at is null or p_measured_at > now() + interval '5 seconds' then
    raise exception 'Invalid model resource benchmark profile' using errcode = '22023';
  end if;

  insert into public.astra_model_resource_profiles
    (model_id, model_revision, runtime_image_digest, modality,
     minimum_vram_mb, safety_headroom_mb, measured_peak_vram_mb,
     benchmark_sample_count, benchmark_gpu_model, benchmark_driver_version,
     benchmark_settings_sha256, measured_at, owner_reviewed, enabled)
  values
    (trim(p_model_id), p_model_revision, p_runtime_image_digest, p_modality,
     p_minimum_vram_mb, p_safety_headroom_mb, p_measured_peak_vram_mb,
     p_benchmark_sample_count, trim(p_benchmark_gpu_model),
     trim(p_benchmark_driver_version), p_benchmark_settings_sha256,
     p_measured_at, false, false)
  on conflict (model_id, model_revision, runtime_image_digest) do update
    set modality = excluded.modality,
        minimum_vram_mb = excluded.minimum_vram_mb,
        safety_headroom_mb = excluded.safety_headroom_mb,
        measured_peak_vram_mb = excluded.measured_peak_vram_mb,
        benchmark_sample_count = excluded.benchmark_sample_count,
        benchmark_gpu_model = excluded.benchmark_gpu_model,
        benchmark_driver_version = excluded.benchmark_driver_version,
        benchmark_settings_sha256 = excluded.benchmark_settings_sha256,
        measured_at = excluded.measured_at,
        owner_reviewed = false,
        enabled = false,
        updated_at = now()
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.astra_record_gpu_observation(text,text,text,integer,integer,text,timestamptz) from public, anon, authenticated;
revoke all on function public.astra_record_model_resource_profile(text,text,text,text,integer,integer,integer,integer,text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.astra_record_gpu_observation(text,text,text,integer,integer,text,timestamptz) to service_role;
grant execute on function public.astra_record_model_resource_profile(text,text,text,text,integer,integer,integer,integer,text,text,text,timestamptz) to service_role;

comment on table public.astra_gpu_devices is
  'Private GPU inventory observations. Device enabled defaults false; observations alone never reserve or authorize a GPU.';
comment on table public.astra_model_resource_profiles is
  'Private benchmark evidence. owner_reviewed and enabled default false and cannot be set through the recording RPC.';
