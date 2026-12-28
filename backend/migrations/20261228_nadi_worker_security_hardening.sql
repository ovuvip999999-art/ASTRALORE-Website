-- NADI worker control-plane hardening.
-- Additive preview migration. Do not apply to production or enable dispatch.
-- The trusted controller must execute and verify a real challenge before calling
-- astra_community_record_worker_benchmark; service-role access is backend-only.

alter table private.astra_community_inference_jobs
  add column if not exists attempts integer not null default 0
  check (attempts between 0 and 3);

create table if not exists private.astra_community_worker_benchmarks (
  worker_id text not null references private.astra_community_workers(worker_id) on delete cascade,
  model_id text not null check (char_length(model_id) between 1 and 160),
  model_revision text not null check (model_revision ~ '^sha256:[a-f0-9]{64}$'),
  challenge_id text not null check (challenge_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'),
  measured_at timestamptz not null,
  expires_at timestamptz not null,
  concurrency integer not null check (concurrency between 1 and 64),
  success_rate numeric not null check (success_rate between 0 and 1),
  aggregate_output_tokens_per_second numeric not null check (aggregate_output_tokens_per_second > 0),
  p10_effective_output_tokens_per_second numeric not null check (p10_effective_output_tokens_per_second > 0),
  created_at timestamptz not null default now(),
  primary key (worker_id, model_id),
  unique (worker_id, challenge_id),
  check (expires_at > measured_at)
);
create index if not exists astra_community_worker_benchmarks_expiry_idx
  on private.astra_community_worker_benchmarks (expires_at);
alter table private.astra_community_worker_benchmarks enable row level security;
revoke all on table private.astra_community_worker_benchmarks from public, anon, authenticated, service_role;

create or replace function private.astra_community_record_worker_benchmark(
  p_worker_id text, p_model_id text, p_model_revision text, p_challenge_id text,
  p_measured_at timestamptz, p_expires_at timestamptz, p_concurrency integer,
  p_success_rate numeric, p_aggregate_output_tokens_per_second numeric,
  p_p10_effective_output_tokens_per_second numeric
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_max_concurrency integer;
  v_model_matches boolean;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if p_worker_id is null or p_model_id is null or char_length(p_model_id) not between 1 and 160
     or p_model_revision is null or p_model_revision !~ '^sha256:[a-f0-9]{64}$'
     or p_challenge_id is null or p_challenge_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
     or p_measured_at is null or p_measured_at > v_now + interval '30 seconds'
     or p_measured_at < v_now - interval '24 hours'
     or p_expires_at is null or p_expires_at <= v_now
     or p_expires_at > p_measured_at + interval '24 hours'
     or p_concurrency is null or p_concurrency < 1 or p_concurrency > 64
     or p_success_rate is null or p_success_rate < 0.99 or p_success_rate > 1
     or p_aggregate_output_tokens_per_second is null or p_aggregate_output_tokens_per_second <= 0
     or p_p10_effective_output_tokens_per_second is null or p_p10_effective_output_tokens_per_second < 10 then
    return false;
  end if;

  select coalesce((w.metadata #>> '{capabilities,maxConcurrency}')::integer, 0),
    exists (select 1 from jsonb_array_elements(w.metadata->'models') model
             where model->>'id' = p_model_id and model->>'revision' = p_model_revision)
    into v_max_concurrency, v_model_matches
    from private.astra_community_workers w
   where w.worker_id = p_worker_id and w.state = 'approved';
  if not found or not v_model_matches or p_concurrency > v_max_concurrency then
    return false;
  end if;

  insert into private.astra_community_worker_benchmarks (
    worker_id, model_id, model_revision, challenge_id, measured_at, expires_at,
    concurrency, success_rate, aggregate_output_tokens_per_second,
    p10_effective_output_tokens_per_second
  ) values (
    p_worker_id, p_model_id, p_model_revision, p_challenge_id, p_measured_at, p_expires_at,
    p_concurrency, p_success_rate, p_aggregate_output_tokens_per_second,
    p_p10_effective_output_tokens_per_second
  )
  on conflict (worker_id, model_id) do update set
    model_revision = excluded.model_revision, challenge_id = excluded.challenge_id,
    measured_at = excluded.measured_at, expires_at = excluded.expires_at,
    concurrency = excluded.concurrency, success_rate = excluded.success_rate,
    aggregate_output_tokens_per_second = excluded.aggregate_output_tokens_per_second,
    p10_effective_output_tokens_per_second = excluded.p10_effective_output_tokens_per_second,
    created_at = v_now;
  return true;
end;
$$;

-- Do not send ASTRA system/developer instructions to a volunteer worker.
create or replace function private.astra_community_enqueue_inference(
  p_request_id text, p_model_id text, p_model_revision text,
  p_consent_receipt_id text, p_payload jsonb
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_message jsonb;
  v_total_chars integer := 0;
begin
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
     or p_model_id is null or char_length(p_model_id) not between 1 and 160
     or p_model_revision is null or p_model_revision !~ '^sha256:[a-f0-9]{64}$'
     or p_consent_receipt_id is null or p_consent_receipt_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
     or p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or not (p_payload ?& array['messages','generation'])
     or octet_length(p_payload::text) > 65536
     or (p_payload - 'messages' - 'generation') <> '{}'::jsonb
     or jsonb_typeof(p_payload->'messages') <> 'array'
     or jsonb_array_length(p_payload->'messages') not between 1 and 32
     or jsonb_typeof(p_payload->'generation') <> 'object'
     or not ((p_payload->'generation') ?& array['maxTokens','temperature'])
     or ((p_payload->'generation') - 'maxTokens' - 'temperature') <> '{}'::jsonb
     or coalesce((p_payload #>> '{generation,maxTokens}')::integer, 0) not between 1 and 8192
     or coalesce((p_payload #>> '{generation,temperature}')::numeric, -1) not between 0 and 2 then
    raise exception 'Invalid or privacy-unsafe community inference job' using errcode = '22023';
  end if;

  for v_message in select value from jsonb_array_elements(p_payload->'messages') loop
    if jsonb_typeof(v_message) <> 'object'
       or not (v_message ?& array['role','content'])
       or (v_message - 'role' - 'content') <> '{}'::jsonb
       or v_message->>'role' is null
       or v_message->>'role' not in ('user','assistant')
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
    select id into v_id from private.astra_community_inference_jobs
     where request_id = p_request_id and model_id = p_model_id
       and model_revision = p_model_revision
       and consent_receipt_id = p_consent_receipt_id and payload = p_payload;
    if v_id is null then
      raise exception 'Community request id conflicts with an existing job' using errcode = '23505';
    end if;
  end if;
  return v_id;
end;
$$;

create or replace function private.astra_community_claim_inference(
  p_worker_id text, p_model_id text, p_lease_seconds integer default 120
) returns table(job_id uuid, request_id text, model_revision text, payload jsonb, lease_token uuid, lease_expires_at timestamptz)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job private.astra_community_inference_jobs;
  v_max_concurrency integer;
  v_benchmark_concurrency integer;
  v_benchmark_revision text;
  v_active_leases integer;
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

  select b.concurrency, b.model_revision
    into v_benchmark_concurrency, v_benchmark_revision
    from private.astra_community_worker_benchmarks b
   where b.worker_id = p_worker_id and b.model_id = p_model_id
     and b.expires_at > pg_catalog.clock_timestamp()
     and b.measured_at <= pg_catalog.clock_timestamp()
     and b.measured_at > pg_catalog.clock_timestamp() - interval '24 hours'
     and b.success_rate >= 0.99
     and b.p10_effective_output_tokens_per_second >= 10;
  if not found then return; end if;

  update private.astra_community_inference_jobs expired
     set state = case
           when expired.expires_at <= pg_catalog.clock_timestamp() then 'expired'
           when expired.attempts >= 3 then 'failed'
           else 'queued'
         end,
         worker_id = null, lease_token = null, lease_expires_at = null,
         updated_at = pg_catalog.clock_timestamp()
   where expired.state = 'leased'
     and expired.lease_expires_at <= pg_catalog.clock_timestamp();

  select count(*)::integer into v_active_leases
    from private.astra_community_inference_jobs j
   where j.worker_id = p_worker_id and j.state = 'leased'
     and j.lease_expires_at > pg_catalog.clock_timestamp();
  if v_active_leases >= least(v_max_concurrency, v_benchmark_concurrency) then return; end if;

  select j.* into v_job
    from private.astra_community_inference_jobs j
   where j.state = 'queued' and j.attempts < 3
     and j.model_id = p_model_id and j.model_revision = v_benchmark_revision
     and j.expires_at > pg_catalog.clock_timestamp()
   order by j.created_at
   for update skip locked
   limit 1;
  if not found then return; end if;

  update private.astra_community_inference_jobs j
     set state = 'leased', worker_id = p_worker_id, lease_token = pg_catalog.gen_random_uuid(),
         lease_expires_at = pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => p_lease_seconds),
         attempts = j.attempts + 1, updated_at = pg_catalog.clock_timestamp()
   where j.id = v_job.id
   returning j.* into v_job;

  return query select v_job.id, v_job.request_id, v_job.model_revision,
    v_job.payload, v_job.lease_token, v_job.lease_expires_at;
end;
$$;

create or replace function private.astra_community_fail_inference(
  p_job_id uuid, p_worker_id text, p_lease_token uuid
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  update private.astra_community_inference_jobs
     set state = case when attempts >= 3 then 'failed' else 'queued' end,
         worker_id = null, lease_token = null, lease_expires_at = null,
         updated_at = pg_catalog.clock_timestamp()
   where id = p_job_id and state = 'leased' and worker_id = p_worker_id
     and lease_token = p_lease_token and lease_expires_at > pg_catalog.clock_timestamp();
  return found;
end;
$$;

revoke all on function private.astra_community_record_worker_benchmark(text,text,text,text,timestamptz,timestamptz,integer,numeric,numeric,numeric) from public, anon, authenticated;
grant execute on function private.astra_community_record_worker_benchmark(text,text,text,text,timestamptz,timestamptz,integer,numeric,numeric,numeric) to service_role;
revoke all on function private.astra_community_enqueue_inference(text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function private.astra_community_enqueue_inference(text,text,text,text,jsonb) to service_role;
revoke all on function private.astra_community_claim_inference(text,text,integer) from public, anon, authenticated;
grant execute on function private.astra_community_claim_inference(text,text,integer) to service_role;
revoke all on function private.astra_community_fail_inference(uuid,text,uuid) from public, anon, authenticated;
grant execute on function private.astra_community_fail_inference(uuid,text,uuid) to service_role;

comment on table private.astra_community_worker_benchmarks is
  'Controller-recorded benchmark results; the claim RPC requires a fresh passing record for the exact model revision.';
