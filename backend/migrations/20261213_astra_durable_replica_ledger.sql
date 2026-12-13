-- ASTRA durable two-copy replica ledger (dormant until two real providers are provisioned).
-- Provider capacity is explicitly registered by the operator; no capacity is inferred.
create schema if not exists private;

create table if not exists private.astra_storage_provider_nodes (
  node_id text primary key check (node_id ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  provider text not null check (length(provider) between 1 and 80),
  failure_domain text not null check (length(failure_domain) between 1 and 120),
  enabled boolean not null default false,
  free_tier_limit_bytes bigint not null check (free_tier_limit_bytes > 0),
  -- Provider usage excluding ASTRA-reserved objects; ASTRA bytes are accounted by reserved_bytes.\n  measured_used_bytes bigint not null default 0 check (measured_used_bytes >= 0),
  reserved_bytes bigint not null default 0 check (reserved_bytes >= 0),
  health_status text not null default 'unknown' check (health_status in ('healthy','degraded','offline','unknown')),
  last_health_check_at timestamptz,
  updated_at timestamptz not null default now(),
  check (measured_used_bytes + reserved_bytes <= free_tier_limit_bytes)
);
create table if not exists private.astra_storage_file_replicas (
  upload_id uuid not null references private.astra_storage_files(upload_id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  node_id text not null references private.astra_storage_provider_nodes(node_id),
  reserved_bytes bigint not null check (reserved_bytes > 0),
  status text not null check (status in ('reserved','writing','verified','repair_needed','delete_pending','deleted')),
  manifest_sha256 text check (manifest_sha256 is null or manifest_sha256 ~ '^[a-f0-9]{64}$'),
  verified_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (upload_id,node_id),
  check ((status='verified' and manifest_sha256 is not null and verified_at is not null)
      or status<>'verified')
);
create index if not exists astra_storage_replicas_owner_idx
  on private.astra_storage_file_replicas(owner_id,upload_id);
alter table private.astra_storage_provider_nodes enable row level security;
alter table private.astra_storage_file_replicas enable row level security;
revoke all on private.astra_storage_provider_nodes from public,anon,authenticated;
revoke all on private.astra_storage_file_replicas from public,anon,authenticated;

-- Called by trusted server-side provisioning/health checks only.
create or replace function private.astra_storage_register_provider_node(
  p_node_id text,p_provider text,p_failure_domain text,p_free_tier_limit_bytes bigint,
  p_measured_used_bytes bigint,p_health_status text
) returns boolean
language plpgsql security definer
set search_path=pg_catalog,private
as $$
begin
  if p_node_id !~ '^[a-z0-9][a-z0-9_-]{0,31}$'
     or p_provider is null or length(p_provider) not between 1 and 80
     or p_failure_domain is null or length(p_failure_domain) not between 1 and 120
     or p_free_tier_limit_bytes<=0 or p_measured_used_bytes<0
     or p_measured_used_bytes>p_free_tier_limit_bytes
     or p_health_status not in ('healthy','degraded','offline','unknown') then
    raise exception 'Invalid provider capacity registration';
  end if;
  insert into private.astra_storage_provider_nodes(
    node_id,provider,failure_domain,enabled,free_tier_limit_bytes,measured_used_bytes,
    health_status,last_health_check_at,updated_at
  ) values (
    p_node_id,p_provider,p_failure_domain,false,p_free_tier_limit_bytes,p_measured_used_bytes,
    p_health_status,now(),now()
  )
  on conflict(node_id) do update set
    provider=excluded.provider,failure_domain=excluded.failure_domain,
    free_tier_limit_bytes=excluded.free_tier_limit_bytes,
    measured_used_bytes=excluded.measured_used_bytes,
    health_status=excluded.health_status,last_health_check_at=now(),updated_at=now(),
    enabled=private.astra_storage_provider_nodes.enabled
      and excluded.measured_used_bytes + private.astra_storage_provider_nodes.reserved_bytes
          <= excluded.free_tier_limit_bytes;
  return true;
end
$$;

create or replace function private.astra_storage_set_provider_enabled(p_node_id text,p_enabled boolean)
returns boolean language plpgsql security definer set search_path=pg_catalog,private
as $$
begin
  update private.astra_storage_provider_nodes
    set enabled=p_enabled and health_status='healthy'
      and last_health_check_at>now()-interval '5 minutes'
      and measured_used_bytes+reserved_bytes<free_tier_limit_bytes,
      updated_at=now()
    where node_id=p_node_id;
  return found;
end
$$;

-- Reserves the same logical file size on exactly two healthy, distinct failure domains.
-- The advisory lock makes selection + reservation atomic across concurrent uploads.
create or replace function private.astra_storage_reserve_two_replicas(
  p_upload_id uuid,p_owner_id uuid,p_size_bytes bigint
) returns jsonb language plpgsql security definer set search_path=pg_catalog,private
as $$
declare v_nodes text[]; v_node text;
begin
  if p_upload_id is null or p_owner_id is null or p_size_bytes<=0 then
    raise exception 'Invalid replica reservation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('astra-two-copy-capacity',0));
  if exists(select 1 from private.astra_storage_file_replicas where upload_id=p_upload_id) then
    select array_agg(node_id order by node_id) into v_nodes
      from private.astra_storage_file_replicas where upload_id=p_upload_id;
    if cardinality(v_nodes)=2 and (select count(*)=2 from private.astra_storage_file_replicas\n      where upload_id=p_upload_id and status in ('reserved','writing','verified')) then\n      return jsonb_build_object('reserved',true,'nodes',v_nodes,'existing',true);\n    end if;
    raise exception 'Replica reservation is incomplete; reconcile before retrying';
  end if;
  select array[a.node_id,b.node_id] into v_nodes
    from private.astra_storage_provider_nodes a
    join private.astra_storage_provider_nodes b
      on a.node_id < b.node_id
     and a.provider <> b.provider
     and a.failure_domain <> b.failure_domain
    where a.enabled and b.enabled
      and a.health_status='healthy' and b.health_status='healthy'
      and a.last_health_check_at>now()-interval '5 minutes'
      and b.last_health_check_at>now()-interval '5 minutes'
      and a.measured_used_bytes+a.reserved_bytes+p_size_bytes<=a.free_tier_limit_bytes
      and b.measured_used_bytes+b.reserved_bytes+p_size_bytes<=b.free_tier_limit_bytes
    order by
      least(a.free_tier_limit_bytes-a.measured_used_bytes-a.reserved_bytes,
            b.free_tier_limit_bytes-b.measured_used_bytes-b.reserved_bytes) desc,
      a.node_id,b.node_id
    limit 1;
  if v_nodes is null then
    return jsonb_build_object('reserved',false,'reason','TWO_HEALTHY_INDEPENDENT_CAPACITIES_UNAVAILABLE');
  end if;
  foreach v_node in array v_nodes loop
    update private.astra_storage_provider_nodes
      set reserved_bytes=reserved_bytes+p_size_bytes,updated_at=now()
      where node_id=v_node and enabled and health_status='healthy'
        and last_health_check_at>now()-interval '5 minutes'
        and measured_used_bytes+reserved_bytes+p_size_bytes<=free_tier_limit_bytes;
    if not found then raise exception 'Provider capacity changed during reservation'; end if;
    insert into private.astra_storage_file_replicas(upload_id,owner_id,node_id,reserved_bytes,status)
      values(p_upload_id,p_owner_id,v_node,p_size_bytes,'reserved');
  end loop;
  return jsonb_build_object('reserved',true,'nodes',v_nodes,'existing',false);
end
$$;

-- Only a trusted verifier may mark a replica verified after provider read-back + SHA-256.
create or replace function private.astra_storage_mark_replica_verified(
  p_upload_id uuid,p_node_id text,p_manifest_sha256 text
) returns boolean language plpgsql security definer set search_path=pg_catalog,private
as $$
begin
  if p_manifest_sha256 is null or p_manifest_sha256 !~ '^[a-f0-9]{64}
  update private.astra_storage_file_replicas
    set status='verified',manifest_sha256=p_manifest_sha256,verified_at=now(),updated_at=now()
    where upload_id=p_upload_id and node_id=p_node_id and status in ('reserved','writing','repair_needed');
  return found;
end
$$;

create or replace function private.astra_storage_two_replicas_verified(p_upload_id uuid,p_manifest_sha256 text)
returns boolean language sql stable security definer set search_path=pg_catalog,private
as $$
  select count(*)=2 and count(*) filter(where status='verified'
    and manifest_sha256=p_manifest_sha256 and verified_at is not null)=2
  from private.astra_storage_file_replicas where upload_id=p_upload_id
$$;

-- Release capacity only after the caller has confirmed deletion at that provider.
create or replace function private.astra_storage_confirm_replica_deleted(p_upload_id uuid,p_node_id text)
returns boolean language plpgsql security definer set search_path=pg_catalog,private
as $$
declare v_bytes bigint;
begin
  select reserved_bytes into v_bytes from private.astra_storage_file_replicas
    where upload_id=p_upload_id and node_id=p_node_id and status in ('delete_pending','repair_needed','reserved','writing','verified')
    for update;
  if not found then return false; end if;
  update private.astra_storage_provider_nodes
    set reserved_bytes=greatest(0,reserved_bytes-v_bytes),updated_at=now()
    where node_id=p_node_id;
  update private.astra_storage_file_replicas
    set status='deleted',updated_at=now()
    where upload_id=p_upload_id and node_id=p_node_id;
  return true;
end
$$;

revoke all on function private.astra_storage_register_provider_node(text,text,text,bigint,bigint,text) from public,anon,authenticated;\nrevoke all on function private.astra_storage_set_provider_enabled(text,boolean) from public,anon,authenticated;\nrevoke all on function private.astra_storage_reserve_two_replicas(uuid,uuid,bigint) from public,anon,authenticated;\nrevoke all on function private.astra_storage_mark_replica_verified(uuid,text,text) from public,anon,authenticated;\nrevoke all on function private.astra_storage_two_replicas_verified(uuid,text) from public,anon,authenticated;\nrevoke all on function private.astra_storage_confirm_replica_deleted(uuid,text) from public,anon,authenticated;\ngrant usage on schema private to service_role;
grant execute on function private.astra_storage_register_provider_node(text,text,text,bigint,bigint,text) to service_role;
grant execute on function private.astra_storage_set_provider_enabled(text,boolean) to service_role;
grant execute on function private.astra_storage_reserve_two_replicas(uuid,uuid,bigint) to service_role;
grant execute on function private.astra_storage_mark_replica_verified(uuid,text,text) to service_role;
grant execute on function private.astra_storage_two_replicas_verified(uuid,text) to service_role;
grant execute on function private.astra_storage_confirm_replica_deleted(uuid,text) to service_role;
 then return false; end if;
  update private.astra_storage_file_replicas
    set status='verified',manifest_sha256=p_manifest_sha256,verified_at=now(),updated_at=now()
    where upload_id=p_upload_id and node_id=p_node_id and status in ('reserved','writing','repair_needed');
  return found;
end
$$;

create or replace function private.astra_storage_two_replicas_verified(p_upload_id uuid,p_manifest_sha256 text)
returns boolean language sql stable security definer set search_path=pg_catalog,private
as $$
  select count(*)=2 and count(*) filter(where status='verified'
    and manifest_sha256=p_manifest_sha256 and verified_at is not null)=2
  from private.astra_storage_file_replicas where upload_id=p_upload_id
$$;

-- Release capacity only after the caller has confirmed deletion at that provider.
create or replace function private.astra_storage_confirm_replica_deleted(p_upload_id uuid,p_node_id text)
returns boolean language plpgsql security definer set search_path=pg_catalog,private
as $$
declare v_bytes bigint;
begin
  select reserved_bytes into v_bytes from private.astra_storage_file_replicas
    where upload_id=p_upload_id and node_id=p_node_id and status in ('delete_pending','repair_needed','reserved','writing','verified')
    for update;
  if not found then return false; end if;
  update private.astra_storage_provider_nodes
    set reserved_bytes=greatest(0,reserved_bytes-v_bytes),updated_at=now()
    where node_id=p_node_id;
  update private.astra_storage_file_replicas
    set status='deleted',updated_at=now()
    where upload_id=p_upload_id and node_id=p_node_id;
  return true;
end
$$;

revoke all on function private.astra_storage_register_provider_node(text,text,text,bigint,bigint,text) from public,anon,authenticated;\nrevoke all on function private.astra_storage_set_provider_enabled(text,boolean) from public,anon,authenticated;\nrevoke all on function private.astra_storage_reserve_two_replicas(uuid,uuid,bigint) from public,anon,authenticated;\nrevoke all on function private.astra_storage_mark_replica_verified(uuid,text,text) from public,anon,authenticated;\nrevoke all on function private.astra_storage_two_replicas_verified(uuid,text) from public,anon,authenticated;\nrevoke all on function private.astra_storage_confirm_replica_deleted(uuid,text) from public,anon,authenticated;\ngrant usage on schema private to service_role;
grant execute on function private.astra_storage_register_provider_node(text,text,text,bigint,bigint,text) to service_role;
grant execute on function private.astra_storage_set_provider_enabled(text,boolean) to service_role;
grant execute on function private.astra_storage_reserve_two_replicas(uuid,uuid,bigint) to service_role;
grant execute on function private.astra_storage_mark_replica_verified(uuid,text,text) to service_role;
grant execute on function private.astra_storage_two_replicas_verified(uuid,text) to service_role;
grant execute on function private.astra_storage_confirm_replica_deleted(uuid,text) to service_role;
