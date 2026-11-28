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
