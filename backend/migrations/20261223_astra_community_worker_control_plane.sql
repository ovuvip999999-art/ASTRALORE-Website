-- ASTRA community inference durable control plane.
-- Preview migration only. Service-role RPCs are the only access path.
-- This does not enroll public workers or route ASTRA traffic by itself.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.astra_community_workers (
  worker_id text primary key check (worker_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$'),
  protocol_version integer not null check (protocol_version = 1),
  metadata jsonb not null check (jsonb_typeof(metadata) = 'object'),
  state text not null default 'pending' check (state in ('pending','approved','revoked')),
  operator_approved_at timestamptz,
  heartbeat_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists astra_community_workers_heartbeat_idx
  on private.astra_community_workers (heartbeat_at desc)
  where state = 'approved';

create table if not exists private.astra_community_worker_nonces (
  nonce text primary key check (nonce ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'),
  expires_at timestamptz not null,
  consumed_at timestamptz not null default now()
);
create index if not exists astra_community_worker_nonces_expiry_idx
  on private.astra_community_worker_nonces (expires_at);

create table if not exists private.astra_community_inference_jobs (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  request_id text not null unique check (request_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'),
  model_id text not null check (char_length(model_id) between 1 and 160),
  model_revision text not null check (model_revision ~ '^sha256:[a-f0-9]{64}$'),
  consent_receipt_id text not null check (consent_receipt_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  state text not null default 'queued' check (state in ('queued','leased','completed','failed','cancelled','expired')),
  worker_id text references private.astra_community_workers(worker_id) on delete restrict,
  lease_token uuid,
  lease_expires_at timestamptz,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  check (
    (state = 'leased' and worker_id is not null and lease_token is not null and lease_expires_at is not null)
    or (state <> 'leased' and worker_id is null and lease_token is null and lease_expires_at is null)
  )
);

create index if not exists astra_community_jobs_dispatch_idx
  on private.astra_community_inference_jobs (model_id, created_at)
  where state = 'queued';
create index if not exists astra_community_jobs_lease_expiry_idx
  on private.astra_community_inference_jobs (lease_expires_at)
  where state = 'leased';

revoke all on table
  private.astra_community_workers,
  private.astra_community_worker_nonces,
  private.astra_community_inference_jobs
from public, anon, authenticated, service_role;

alter table private.astra_community_workers enable row level security;
alter table private.astra_community_worker_nonces enable row level security;
alter table private.astra_community_inference_jobs enable row level security;

grant usage on schema private to service_role;

create or replace function private.astra_community_consume_worker_nonce(
  p_nonce text,
  p_expires_at timestamptz
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_nonce is null or p_nonce !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
     or p_expires_at is null
     or p_expires_at <= pg_catalog.clock_timestamp()
     or p_expires_at > pg_catalog.clock_timestamp() + interval '3 minutes' then
    return false;
  end if;
  insert into private.astra_community_worker_nonces(nonce, expires_at)
  values (p_nonce, p_expires_at)
  on conflict (nonce) do nothing;
  return found;
end;
$$;

create or replace function private.astra_community_register_worker(
  p_worker_id text,
  p_protocol_version integer,
  p_metadata jsonb
) returns text
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$'
     or p_protocol_version <> 1
     or p_metadata is null or jsonb_typeof(p_metadata) <> 'object'
     or not (p_metadata ?& array['protocolVersion','workerId','models','hardware','capabilities'])
     or octet_length(p_metadata::text) > 16384
     or (p_metadata - array['protocolVersion','workerId','models','hardware','capabilities']) <> '{}'::jsonb
     or p_metadata->>'workerId' is distinct from p_worker_id
     or coalesce((p_metadata->>'protocolVersion')::integer, 0) <> p_protocol_version
     or jsonb_typeof(p_metadata->'capabilities') <> 'object'
     or not ((p_metadata->'capabilities') ?& array['maxConcurrency','supportsStreaming','supportsVision'])
     or (p_metadata->'capabilities' - array['maxConcurrency','supportsStreaming','supportsVision']) <> '{}'::jsonb
     or coalesce((p_metadata #>> '{capabilities,maxConcurrency}')::integer, 0) not between 1 and 64
     or jsonb_typeof(p_metadata #> '{capabilities,supportsStreaming}') <> 'boolean'
     or jsonb_typeof(p_metadata #> '{capabilities,supportsVision}') <> 'boolean'
     or jsonb_typeof(p_metadata->'hardware') <> 'object'
     or not ((p_metadata->'hardware') ?& array['accelerator','vramMb','ramMb'])
     or (p_metadata->'hardware' - array['accelerator','vramMb','ramMb']) <> '{}'::jsonb
     or coalesce(char_length(p_metadata #>> '{hardware,accelerator}'), 0) not between 1 and 100
     or coalesce((p_metadata #>> '{hardware,vramMb}')::integer, -1) not between 0 and 2000000
     or coalesce((p_metadata #>> '{hardware,ramMb}')::integer, 0) not between 512 and 4000000
     or jsonb_typeof(p_metadata->'models') <> 'array'
     or jsonb_array_length(p_metadata->'models') not between 1 and 8 then
    raise exception 'Invalid community worker registration' using errcode = '22023';
  end if;

  for v_model in select value from jsonb_array_elements(p_metadata->'models') loop
    if jsonb_typeof(v_model) <> 'object'
       or (v_model - array['id','revision','license','runtime','contextTokens']) <> '{}'::jsonb
       or char_length(v_model->>'id') not between 1 and 160
       or v_model->>'revision' !~ '^sha256:[a-f0-9]{64}
  values (p_worker_id, p_protocol_version, p_metadata)
  on conflict (worker_id) do update
    set metadata = excluded.metadata, updated_at = pg_catalog.clock_timestamp()
    where private.astra_community_workers.state = 'pending'
      and private.astra_community_workers.protocol_version = excluded.protocol_version;

  return coalesce((select state from private.astra_community_workers where worker_id = p_worker_id), 'rejected');
end;
$$;

create or replace function private.astra_community_approve_worker(
  p_worker_id text
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  update private.astra_community_workers
     set state = 'approved', operator_approved_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
   where worker_id = p_worker_id and state = 'pending';
  return found;
end;
$$;

create or replace function private.astra_community_revoke_worker(
  p_worker_id text
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  update private.astra_community_workers
     set state = 'revoked', updated_at = pg_catalog.clock_timestamp()
   where worker_id = p_worker_id and state <> 'revoked';
  if not found then return false; end if;
  update private.astra_community_inference_jobs
     set state = 'queued', worker_id = null, lease_token = null, lease_expires_at = null,
         updated_at = pg_catalog.clock_timestamp()
   where worker_id = p_worker_id and state = 'leased';
  return true;
end;
$$;

create or replace function private.astra_community_worker_heartbeat(
  p_worker_id text
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  update private.astra_community_workers
     set heartbeat_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
   where worker_id = p_worker_id and state = 'approved';
  return found;
end;
$$;

create or replace function private.astra_community_enqueue_inference(
  p_request_id text,
  p_model_id text,
  p_model_revision text,
  p_consent_receipt_id text,
  p_payload jsonb
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare v_id uuid; v_message jsonb; v_total_chars integer := 0;
begin
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
     or p_model_id is null or char_length(p_model_id) not between 1 and 160
     or p_model_revision is null or p_model_revision !~ '^sha256:[a-f0-9]{64}$'
     or p_consent_receipt_id is null or p_consent_receipt_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
     or p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or not (p_payload ?& array['messages','generation'])
     or octet_length(p_payload::text) > 65536
     or (p_payload - array['messages','generation']) <> '{}'::jsonb
     or jsonb_typeof(p_payload->'messages') <> 'array'
     or jsonb_array_length(p_payload->'messages') not between 1 and 32
     or jsonb_typeof(p_payload->'generation') <> 'object'
     or (p_payload->'generation' - array['maxTokens','temperature']) <> '{}'::jsonb
     or coalesce((p_payload #>> '{generation,maxTokens}')::integer, 0) not between 1 and 8192
     or coalesce((p_payload #>> '{generation,temperature}')::numeric, -1) not between 0 and 2 then
    raise exception 'Invalid or privacy-unsafe community inference job' using errcode = '22023';
  end if;
  for v_message in select value from jsonb_array_elements(p_payload->'messages') loop
    if jsonb_typeof(v_message) <> 'object'
       or not (v_message ?& array['role','content'])
       or (v_message - array['role','content']) <> '{}'::jsonb
       or v_message->>'role' is null or v_message->>'role' not in ('system','user','assistant')
       or jsonb_typeof(v_message->'content') <> 'string'
       or char_length(v_message->>'content') not between 1 and 32000 then
      raise exception 'Invalid community inference message' using errcode = '22023';
    end if;
    v_total_chars := v_total_chars + char_length(v_message->>'content');
  end loop;
  if v_total_chars > 64000 then
    raise exception 'Community inference messages exceed total content limit' using errcode = '22023';
  end if;

  insert into private.astra_community_inference_jobs
    (request_id, model_id, model_revision, consent_receipt_id, payload)
  values (p_request_id, p_model_id, p_model_revision, p_consent_receipt_id, p_payload)
  on conflict (request_id) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id
      from private.astra_community_inference_jobs
     where request_id = p_request_id
       and model_id = p_model_id
       and model_revision = p_model_revision
       and consent_receipt_id = p_consent_receipt_id
       and payload = p_payload;
    if v_id is null then
      raise exception 'Community request id conflicts with an existing job' using errcode = '23505';
    end if;
  end if;
  return v_id;
end;
$$;

create or replace function private.astra_community_claim_inference(
  p_worker_id text,
  p_model_id text,
  p_lease_seconds integer default 120
) returns table(job_id uuid, request_id text, model_revision text, payload jsonb, lease_token uuid, lease_expires_at timestamptz)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job private.astra_community_inference_jobs;
  v_max_concurrency integer;
  v_active_leases integer;
  v_model jsonb;
begin
  if p_lease_seconds is null or p_lease_seconds not between 15 and 300 then
    raise exception 'Invalid community lease duration' using errcode = '22023';
  end if;
  select coalesce((w.metadata #>> '{capabilities,maxConcurrency}')::integer, 0)
    into v_max_concurrency
    from private.astra_community_workers w
   where w.worker_id = p_worker_id and w.state = 'approved'
     and w.heartbeat_at > pg_catalog.clock_timestamp() - interval '45 seconds'
   for update;
  if not found or v_max_concurrency < 1 or v_max_concurrency > 64 then return; end if;

  update private.astra_community_inference_jobs
     set state = 'queued', worker_id = null, lease_token = null, lease_expires_at = null,
         updated_at = pg_catalog.clock_timestamp()
   where state = 'leased' and lease_expires_at <= pg_catalog.clock_timestamp();

  select count(*)::integer into v_active_leases
    from private.astra_community_inference_jobs j
   where j.worker_id = p_worker_id and j.state = 'leased'
     and j.lease_expires_at > pg_catalog.clock_timestamp();
  if v_active_leases >= v_max_concurrency then return; end if;

  select j.* into v_job
    from private.astra_community_inference_jobs j
   where j.state = 'queued' and j.model_id = p_model_id and j.expires_at > pg_catalog.clock_timestamp()
     and exists (
       select 1
         from private.astra_community_workers w,
              lateral jsonb_array_elements(w.metadata->'models') advertised(model)
        where w.worker_id = p_worker_id
          and advertised.model->>'id' = j.model_id
          and advertised.model->>'revision' = j.model_revision
     )
   order by j.created_at
   for update skip locked
   limit 1;
  if not found then return; end if;

  update private.astra_community_inference_jobs j
     set state = 'leased', worker_id = p_worker_id, lease_token = pg_catalog.gen_random_uuid(),
         lease_expires_at = pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => p_lease_seconds),
         updated_at = pg_catalog.clock_timestamp()
   where j.id = v_job.id
   returning j.* into v_job;

  return query select v_job.id, v_job.request_id, v_job.model_revision,
    v_job.payload, v_job.lease_token, v_job.lease_expires_at;
end;
$$;

create or replace function private.astra_community_complete_inference(
  p_job_id uuid,
  p_worker_id text,
  p_lease_token uuid,
  p_result jsonb
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_result is null or jsonb_typeof(p_result) <> 'object'
     or octet_length(p_result::text) > 65536 then return false; end if;
  update private.astra_community_inference_jobs
     set state = 'completed', result = p_result, updated_at = pg_catalog.clock_timestamp(),
         worker_id = null, lease_token = null, lease_expires_at = null
   where id = p_job_id and state = 'leased' and worker_id = p_worker_id
     and lease_token = p_lease_token and lease_expires_at > pg_catalog.clock_timestamp();
  return found;
end;
$$;

create or replace function private.astra_community_fail_inference(
  p_job_id uuid,
  p_worker_id text,
  p_lease_token uuid
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  update private.astra_community_inference_jobs
     set state = 'queued', worker_id = null, lease_token = null, lease_expires_at = null,
         updated_at = pg_catalog.clock_timestamp()
   where id = p_job_id and state = 'leased' and worker_id = p_worker_id
     and lease_token = p_lease_token and lease_expires_at > pg_catalog.clock_timestamp();
  return found;
end;
$$;

create or replace function private.astra_community_take_result(
  p_request_id text,
  p_consent_receipt_id text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_result jsonb;
begin
  select result into v_result
    from private.astra_community_inference_jobs
   where request_id = p_request_id and consent_receipt_id = p_consent_receipt_id
     and state = 'completed' and expires_at > pg_catalog.clock_timestamp()
   for update;
  if not found then return null; end if;
  update private.astra_community_inference_jobs
     set result = null, state = 'expired', updated_at = pg_catalog.clock_timestamp()
   where request_id = p_request_id and consent_receipt_id = p_consent_receipt_id;
  return v_result;
end;
$$;

-- Keep nonce/job retention bounded. Call from the existing scheduled cleanup path.
create or replace function private.astra_community_cleanup_expired()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare v_count integer;
begin
  delete from private.astra_community_worker_nonces where expires_at < pg_catalog.clock_timestamp();
  delete from private.astra_community_inference_jobs
   where expires_at < pg_catalog.clock_timestamp()
      or (state in ('completed','failed','cancelled','expired')
          and updated_at < pg_catalog.clock_timestamp() - interval '1 hour');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.astra_community_consume_worker_nonce(text,timestamptz) from public, anon, authenticated;
revoke all on function private.astra_community_register_worker(text,integer,jsonb) from public, anon, authenticated;
revoke all on function private.astra_community_approve_worker(text) from public, anon, authenticated;
revoke all on function private.astra_community_revoke_worker(text) from public, anon, authenticated;
revoke all on function private.astra_community_worker_heartbeat(text) from public, anon, authenticated;
revoke all on function private.astra_community_enqueue_inference(text,text,text,text,jsonb) from public, anon, authenticated;
revoke all on function private.astra_community_claim_inference(text,text,integer) from public, anon, authenticated;
revoke all on function private.astra_community_complete_inference(uuid,text,uuid,jsonb) from public, anon, authenticated;
revoke all on function private.astra_community_fail_inference(uuid,text,uuid) from public, anon, authenticated;
revoke all on function private.astra_community_take_result(text,text) from public, anon, authenticated;
revoke all on function private.astra_community_cleanup_expired() from public, anon, authenticated;

grant execute on function private.astra_community_consume_worker_nonce(text,timestamptz) to service_role;
grant execute on function private.astra_community_register_worker(text,integer,jsonb) to service_role;
grant execute on function private.astra_community_approve_worker(text) to service_role;
grant execute on function private.astra_community_revoke_worker(text) to service_role;
grant execute on function private.astra_community_worker_heartbeat(text) to service_role;
grant execute on function private.astra_community_enqueue_inference(text,text,text,text,jsonb) to service_role;
grant execute on function private.astra_community_claim_inference(text,text,integer) to service_role;
grant execute on function private.astra_community_complete_inference(uuid,text,uuid,jsonb) to service_role;
grant execute on function private.astra_community_fail_inference(uuid,text,uuid) to service_role;
grant execute on function private.astra_community_take_result(text,text) to service_role;
grant execute on function private.astra_community_cleanup_expired() to service_role;

comment on schema private is 'Private ASTRA data and control-plane tables; no client direct access.';
comment on table private.astra_community_inference_jobs is
  'Short-lived, consented community inference queue. Lease tokens fence stale workers; payload/result retention is bounded.';

       or char_length(v_model->>'license') not between 1 and 80
       or char_length(v_model->>'runtime') not between 1 and 80
       or coalesce((v_model->>'contextTokens')::integer, 0) not between 1024 and 1000000 then
      raise exception 'Invalid community worker model metadata' using errcode = '22023';
    end if;
  end loop;

  insert into private.astra_community_workers(worker_id, protocol_version, metadata)
  values (p_worker_id, p_protocol_version, p_metadata)
  on conflict (worker_id) do update
    set metadata = excluded.metadata, updated_at = pg_catalog.clock_timestamp()
    where private.astra_community_workers.state = 'pending'
      and private.astra_community_workers.protocol_version = excluded.protocol_version;

  return coalesce((select state from private.astra_community_workers where worker_id = p_worker_id), 'rejected');
end;
$$;

create or replace function private.astra_community_approve_worker(
  p_worker_id text
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  update private.astra_community_workers
     set state = 'approved', operator_approved_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
   where worker_id = p_worker_id and state = 'pending';
  return found;
end;
$$;

create or replace function private.astra_community_revoke_worker(
  p_worker_id text
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  update private.astra_community_workers
     set state = 'revoked', updated_at = pg_catalog.clock_timestamp()
   where worker_id = p_worker_id and state <> 'revoked';
  if not found then return false; end if;
  update private.astra_community_inference_jobs
     set state = 'queued', worker_id = null, lease_token = null, lease_expires_at = null,
         updated_at = pg_catalog.clock_timestamp()
   where worker_id = p_worker_id and state = 'leased';
  return true;
end;
$$;

create or replace function private.astra_community_worker_heartbeat(
  p_worker_id text
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  update private.astra_community_workers
     set heartbeat_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
   where worker_id = p_worker_id and state = 'approved';
  return found;
end;
$$;

create or replace function private.astra_community_enqueue_inference(
  p_request_id text,
  p_model_id text,
  p_model_revision text,
  p_consent_receipt_id text,
  p_payload jsonb
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare v_id uuid; v_message jsonb; v_total_chars integer := 0;
begin
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
     or p_model_id is null or char_length(p_model_id) not between 1 and 160
     or p_model_revision is null or p_model_revision !~ '^sha256:[a-f0-9]{64}$'
     or p_consent_receipt_id is null or p_consent_receipt_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
     or p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or octet_length(p_payload::text) > 65536
     or (p_payload - array['messages','generation']) <> '{}'::jsonb
     or jsonb_typeof(p_payload->'messages') <> 'array'
     or jsonb_array_length(p_payload->'messages') not between 1 and 32
     or jsonb_typeof(p_payload->'generation') <> 'object'
     or (p_payload->'generation' - array['maxTokens','temperature']) <> '{}'::jsonb
     or coalesce((p_payload #>> '{generation,maxTokens}')::integer, 0) not between 1 and 8192
     or coalesce((p_payload #>> '{generation,temperature}')::numeric, -1) not between 0 and 2 then
    raise exception 'Invalid or privacy-unsafe community inference job' using errcode = '22023';
  end if;
  for v_message in select value from jsonb_array_elements(p_payload->'messages') loop
    if jsonb_typeof(v_message) <> 'object'
       or (v_message - array['role','content']) <> '{}'::jsonb
       or v_message->>'role' not in ('system','user','assistant')
       or jsonb_typeof(v_message->'content') <> 'string'
       or char_length(v_message->>'content') not between 1 and 32000 then
      raise exception 'Invalid community inference message' using errcode = '22023';
    end if;
    v_total_chars := v_total_chars + char_length(v_message->>'content');
  end loop;
  if v_total_chars > 64000 then
    raise exception 'Community inference messages exceed total content limit' using errcode = '22023';
  end if;

  insert into private.astra_community_inference_jobs
    (request_id, model_id, model_revision, consent_receipt_id, payload)
  values (p_request_id, p_model_id, p_model_revision, p_consent_receipt_id, p_payload)
  on conflict (request_id) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from private.astra_community_inference_jobs where request_id = p_request_id;
  end if;
  return v_id;
end;
$$;

create or replace function private.astra_community_claim_inference(
  p_worker_id text,
  p_model_id text,
  p_lease_seconds integer default 120
) returns table(job_id uuid, request_id text, model_revision text, payload jsonb, lease_token uuid, lease_expires_at timestamptz)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job private.astra_community_inference_jobs;
  v_max_concurrency integer;
  v_active_leases integer;
  v_model jsonb;
begin
  if p_lease_seconds is null or p_lease_seconds not between 15 and 300 then
    raise exception 'Invalid community lease duration' using errcode = '22023';
  end if;
  if not exists (
    select 1 from private.astra_community_workers w
     where w.worker_id = p_worker_id and w.state = 'approved'
       and w.heartbeat_at > pg_catalog.clock_timestamp() - interval '45 seconds'
  ) then return; end if;

  update private.astra_community_inference_jobs
     set state = 'queued', worker_id = null, lease_token = null, lease_expires_at = null,
         updated_at = pg_catalog.clock_timestamp()
   where state = 'leased' and lease_expires_at <= pg_catalog.clock_timestamp();

  select count(*)::integer into v_active_leases
    from private.astra_community_inference_jobs j
   where j.worker_id = p_worker_id and j.state = 'leased'
     and j.lease_expires_at > pg_catalog.clock_timestamp();
  if v_active_leases >= v_max_concurrency then return; end if;

  select j.* into v_job
    from private.astra_community_inference_jobs j
   where j.state = 'queued' and j.model_id = p_model_id and j.expires_at > pg_catalog.clock_timestamp()
   order by j.created_at
   for update skip locked
   limit 1;
  if not found then return; end if;

  update private.astra_community_inference_jobs j
     set state = 'leased', worker_id = p_worker_id, lease_token = pg_catalog.gen_random_uuid(),
         lease_expires_at = pg_catalog.clock_timestamp() + pg_catalog.pg_catalog.make_interval(secs => p_lease_seconds),
         updated_at = pg_catalog.clock_timestamp()
   where j.id = v_job.id
   returning j.* into v_job;

  return query select v_job.id, v_job.request_id, v_job.model_revision,
    v_job.payload, v_job.lease_token, v_job.lease_expires_at;
end;
$$;

create or replace function private.astra_community_complete_inference(
  p_job_id uuid,
  p_worker_id text,
  p_lease_token uuid,
  p_result jsonb
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_result is null or jsonb_typeof(p_result) <> 'object'
     or octet_length(p_result::text) > 65536 then return false; end if;
  update private.astra_community_inference_jobs
     set state = 'completed', result = p_result, updated_at = pg_catalog.clock_timestamp(),
         worker_id = null, lease_token = null, lease_expires_at = null
   where id = p_job_id and state = 'leased' and worker_id = p_worker_id
     and lease_token = p_lease_token and lease_expires_at > pg_catalog.clock_timestamp();
  return found;
end;
$$;

create or replace function private.astra_community_fail_inference(
  p_job_id uuid,
  p_worker_id text,
  p_lease_token uuid
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  update private.astra_community_inference_jobs
     set state = 'queued', worker_id = null, lease_token = null, lease_expires_at = null,
         updated_at = pg_catalog.clock_timestamp()
   where id = p_job_id and state = 'leased' and worker_id = p_worker_id
     and lease_token = p_lease_token and lease_expires_at > pg_catalog.clock_timestamp();
  return found;
end;
$$;

create or replace function private.astra_community_take_result(
  p_request_id text,
  p_consent_receipt_id text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_result jsonb;
begin
  select result into v_result
    from private.astra_community_inference_jobs
   where request_id = p_request_id and consent_receipt_id = p_consent_receipt_id
     and state = 'completed' and expires_at > pg_catalog.clock_timestamp()
   for update;
  if not found then return null; end if;
  update private.astra_community_inference_jobs
     set result = null, state = 'expired', updated_at = pg_catalog.clock_timestamp()
   where request_id = p_request_id and consent_receipt_id = p_consent_receipt_id;
  return v_result;
end;
$$;

-- Keep nonce/job retention bounded. Call from the existing scheduled cleanup path.
create or replace function private.astra_community_cleanup_expired()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare v_count integer;
begin
  delete from private.astra_community_worker_nonces where expires_at < pg_catalog.clock_timestamp();
  delete from private.astra_community_inference_jobs
   where expires_at < pg_catalog.clock_timestamp()
      or (state in ('completed','failed','cancelled','expired')
          and updated_at < pg_catalog.clock_timestamp() - interval '1 hour');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.astra_community_consume_worker_nonce(text,timestamptz) from public, anon, authenticated;
revoke all on function private.astra_community_register_worker(text,integer,jsonb) from public, anon, authenticated;
revoke all on function private.astra_community_approve_worker(text) from public, anon, authenticated;
revoke all on function private.astra_community_revoke_worker(text) from public, anon, authenticated;
revoke all on function private.astra_community_worker_heartbeat(text) from public, anon, authenticated;
revoke all on function private.astra_community_enqueue_inference(text,text,text,text,jsonb) from public, anon, authenticated;
revoke all on function private.astra_community_claim_inference(text,text,integer) from public, anon, authenticated;
revoke all on function private.astra_community_complete_inference(uuid,text,uuid,jsonb) from public, anon, authenticated;
revoke all on function private.astra_community_fail_inference(uuid,text,uuid) from public, anon, authenticated;
revoke all on function private.astra_community_take_result(text,text) from public, anon, authenticated;
revoke all on function private.astra_community_cleanup_expired() from public, anon, authenticated;

grant execute on function private.astra_community_consume_worker_nonce(text,timestamptz) to service_role;
grant execute on function private.astra_community_register_worker(text,integer,jsonb) to service_role;
grant execute on function private.astra_community_approve_worker(text) to service_role;
grant execute on function private.astra_community_revoke_worker(text) to service_role;
grant execute on function private.astra_community_worker_heartbeat(text) to service_role;
grant execute on function private.astra_community_enqueue_inference(text,text,text,text,jsonb) to service_role;
grant execute on function private.astra_community_claim_inference(text,text,integer) to service_role;
grant execute on function private.astra_community_complete_inference(uuid,text,uuid,jsonb) to service_role;
grant execute on function private.astra_community_fail_inference(uuid,text,uuid) to service_role;
grant execute on function private.astra_community_take_result(text,text) to service_role;
grant execute on function private.astra_community_cleanup_expired() to service_role;

comment on schema private is 'Private ASTRA data and control-plane tables; no client direct access.';
comment on table private.astra_community_inference_jobs is
  'Short-lived, consented community inference queue. Lease tokens fence stale workers; payload/result retention is bounded.';
