-- GPU crash recovery must fail closed until a trusted host-side agent
-- verifies that every sandbox associated with the expired reservation stopped.
-- Never make a GPU schedulable merely because a timer elapsed.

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
      set quarantined_until = 'infinity'::timestamptz,
          updated_at = now()
      from public.astra_gpu_reservations r
      where r.id = new.gpu_reservation_id
        and d.id = r.gpu_device_id;
  end if;
  return new;
end;
$$;

-- Upgrade any finite quarantine created by the initial 0016 implementation.
update public.astra_gpu_devices d
set quarantined_until = 'infinity'::timestamptz,
    updated_at = now()
where exists (
  select 1
  from public.astra_gpu_reservations r
  where r.gpu_device_id = d.id
    and r.release_reason = 'lease_expired'
);

-- The logical-only claim RPC must not remain available as a bypass once the
-- worker moves to GPU-bound claims. No worker API should call this RPC.
revoke all on function public.astra_claim_generation_jobs_v2(text,text,integer,integer)
  from public, anon, authenticated, service_role;
drop function if exists public.astra_claim_generation_jobs_v2(text,text,integer,integer);

comment on function public.astra_sync_gpu_reservation_from_job() is
  'Synchronizes reservation leases. Expired worker leases permanently quarantine the physical GPU until trusted host-side reconciliation verifies sandbox termination.';
