-- ASTRA generic execution queue and private source-artifact metadata.
-- Additive preview foundation only. No runner is enabled by this migration.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('astra-execution-sources','astra-execution-sources',false,250000,array['application/json'])
on conflict (id) do update set public=false,file_size_limit=250000,allowed_mime_types=array['application/json'];

create table if not exists public.astra_execution_artifacts (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 object_path text not null unique,
 manifest_sha256 text not null check (manifest_sha256 ~ '^[a-f0-9]{64}$'),
 byte_size integer not null check (byte_size between 1 and 250000),
 file_count integer not null check (file_count between 1 and 40),
 target text not null check (target in ('node','web')),
 toolchain text not null check (toolchain in ('node22','node22-vite','node22-typescript','static-web')),
 status text not null default 'ready' check (status in ('ready','deleted')),
 created_at timestamptz not null default now(),
 constraint astra_execution_artifact_path_owner check (object_path = user_id::text || '/' || id::text || '.json'),
 constraint astra_execution_artifact_id_user_unique unique(id,user_id)
);
create index if not exists astra_execution_artifacts_user_history_idx
 on public.astra_execution_artifacts(user_id,created_at desc);
alter table public.astra_execution_artifacts enable row level security;
drop policy if exists "Users can read their own execution artifacts" on public.astra_execution_artifacts;
create policy "Users can read their own execution artifacts" on public.astra_execution_artifacts
 for select to authenticated using ((select auth.uid())=user_id);
revoke all on public.astra_execution_artifacts from public,anon,authenticated;
grant select on public.astra_execution_artifacts to authenticated;
grant select,insert,update,delete on public.astra_execution_artifacts to service_role;

create table if not exists public.astra_execution_jobs (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 artifact_id uuid not null references public.astra_execution_artifacts(id) on delete restrict,
 task_type text not null check (task_type in ('build','test','browser_test')),
 resource_class text not null check (resource_class in ('cpu','browser')),
 payload jsonb not null check (
  jsonb_typeof(payload)='object' and pg_column_size(payload)<=2048
  and jsonb_object_length(payload)=4
  and payload ?& array['artifact_id','manifest_sha256','target','toolchain']
 ),
 idempotency_key text not null check (char_length(idempotency_key) between 8 and 128),
 status text not null default 'queued' check (status in ('queued','running','succeeded','failed','cancelled')),
 attempts integer not null default 0 check (attempts between 0 and 3),
 max_attempts integer not null default 3 check (max_attempts=3),
 available_at timestamptz not null default now(),
 lease_owner text,
 lease_token uuid,
 lease_expires_at timestamptz,
 heartbeat_at timestamptz,
 cancel_requested boolean not null default false,
 result jsonb check (result is null or (jsonb_typeof(result)='object' and pg_column_size(result)<=8192)),
 error_code text check (error_code is null or error_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
 last_error_code text check (last_error_code is null or last_error_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 completed_at timestamptz,
 constraint astra_execution_idempotency unique(user_id,idempotency_key),
 constraint astra_execution_artifact_owner foreign key(artifact_id,user_id)
  references public.astra_execution_artifacts(id,user_id) on delete restrict,
 constraint astra_execution_lease_state check (
  (status='running' and lease_owner is not null and lease_token is not null and lease_expires_at is not null)
  or (status<>'running' and lease_owner is null and lease_token is null and lease_expires_at is null)
 ),
 constraint astra_execution_terminal_time check (
  (status in ('succeeded','failed','cancelled') and completed_at is not null)
  or (status in ('queued','running') and completed_at is null)
 ),
 constraint astra_execution_result_state check (
  (status='succeeded' and result is not null and error_code is null)
  or (status<>'succeeded' and result is null)
 ),
 constraint astra_execution_error_state check (
  (status='failed' and error_code is not null) or (status<>'failed' and error_code is null)
 )
);
create index if not exists astra_execution_queue_idx on public.astra_execution_jobs(available_at,created_at) where status='queued';
create index if not exists astra_execution_lease_idx on public.astra_execution_jobs(lease_expires_at) where status='running';
create index if not exists astra_execution_user_history_idx on public.astra_execution_jobs(user_id,created_at desc);
create index if not exists astra_execution_user_active_idx on public.astra_execution_jobs(user_id,status) where status in ('queued','running');
alter table public.astra_execution_jobs enable row level security;
drop policy if exists "Users can read their own execution jobs" on public.astra_execution_jobs;
create policy "Users can read their own execution jobs" on public.astra_execution_jobs
 for select to authenticated using ((select auth.uid())=user_id);
revoke all on public.astra_execution_jobs from public,anon,authenticated;
grant select on public.astra_execution_jobs to authenticated;
grant select,insert,update on public.astra_execution_jobs to service_role;

create table if not exists public.astra_execution_user_fairness (
 user_id uuid primary key references auth.users(id) on delete cascade,
 last_claimed_at timestamptz,
 jobs_claimed bigint not null default 0 check (jobs_claimed>=0)
);
alter table public.astra_execution_user_fairness enable row level security;
revoke all on public.astra_execution_user_fairness from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.astra_execution_user_fairness to service_role;

create table if not exists public.astra_execution_capacity (
 singleton boolean primary key default true check(singleton),
 max_active_global integer not null default 2 check(max_active_global between 0 and 64),
 max_active_browser integer not null default 1 check(max_active_browser between 0 and 16),
 max_pending_global integer not null default 1000 check(max_pending_global between 1 and 100000),
 max_pending_per_user integer not null default 3 check(max_pending_per_user between 1 and 100),
 updated_at timestamptz not null default now(),
 constraint astra_execution_capacity_browser check(max_active_browser<=max_active_global)
);
insert into public.astra_execution_capacity(singleton) values(true) on conflict(singleton) do nothing;
alter table public.astra_execution_capacity enable row level security;
revoke all on public.astra_execution_capacity from public,anon,authenticated,service_role;
grant select,update on public.astra_execution_capacity to service_role;

create or replace function public.astra_enqueue_execution_job(
 p_user_id uuid,p_task_type text,p_payload jsonb,p_idempotency_key text
) returns jsonb language plpgsql security invoker
set search_path=pg_catalog,public,pg_temp as $$
declare v_job public.astra_execution_jobs; v_artifact public.astra_execution_artifacts; v_capacity public.astra_execution_capacity;
begin
 if p_user_id is null or p_task_type is null or p_task_type not in ('build','test','browser_test')
 or p_payload is null or jsonb_typeof(p_payload)<>'object' or pg_column_size(p_payload)>2048
 or jsonb_object_length(p_payload)<>4 or not (p_payload ?& array['artifact_id','manifest_sha256','target','toolchain'])
 or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then
  raise exception 'Invalid ASTRA execution job' using errcode='22023';
 end if;
 if coalesce(p_payload->>'artifact_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 or coalesce(p_payload->>'manifest_sha256','') !~ '^[a-f0-9]{64}$'
 or coalesce(p_payload->>'target','') not in ('node','web')
 or coalesce(p_payload->>'toolchain','') not in ('node22','node22-vite','node22-typescript','static-web')
 or (p_task_type='browser_test' and coalesce(p_payload->>'target','')<>'web') then
  raise exception 'Unsupported ASTRA execution artifact reference' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,0));
 perform pg_advisory_xact_lock(0,10081);
 select * into v_job from public.astra_execution_jobs where user_id=p_user_id and idempotency_key=p_idempotency_key for update;
 if found then
  if v_job.task_type<>p_task_type or v_job.payload<>p_payload then
   raise exception 'Execution idempotency key reused with different payload' using errcode='22023';
  end if;
  return to_jsonb(v_job);
 end if;
 select * into v_artifact from public.astra_execution_artifacts
  where id=(p_payload->>'artifact_id')::uuid and user_id=p_user_id and status='ready' for share;
 if not found or v_artifact.manifest_sha256<>p_payload->>'manifest_sha256'
 or v_artifact.target<>p_payload->>'target' or v_artifact.toolchain<>p_payload->>'toolchain' then
  raise exception 'Execution source artifact is missing or does not belong to this user' using errcode='42501';
 end if;
 select * into v_capacity from public.astra_execution_capacity where singleton=true;
 if not found then raise exception 'Execution capacity configuration unavailable' using errcode='55000'; end if;
 if (select count(*) from public.astra_execution_jobs where user_id=p_user_id and status='queued')>=v_capacity.max_pending_per_user then
  raise exception 'Per-user pending execution limit reached' using errcode='54000';
 end if;
 if (select count(*) from public.astra_execution_jobs where status in ('queued','running'))>=v_capacity.max_pending_global then
  raise exception 'ASTRA execution queue is full' using errcode='54000';
 end if;
 insert into public.astra_execution_jobs(user_id,artifact_id,task_type,resource_class,payload,idempotency_key)
 values(p_user_id,v_artifact.id,p_task_type,case when p_task_type='browser_test' then 'browser' else 'cpu' end,p_payload,p_idempotency_key)
 returning * into v_job;
 return to_jsonb(v_job);
end $$;

create or replace function public.astra_claim_execution_job(p_worker_id text,p_lease_seconds integer default 120)
returns jsonb language plpgsql security invoker
set search_path=pg_catalog,public,pg_temp as $$
declare v_job public.astra_execution_jobs; v_capacity public.astra_execution_capacity; v_active integer; v_browser integer;
begin
 if p_worker_id is null or char_length(trim(p_worker_id)) not between 1 and 100
 or p_lease_seconds is null or p_lease_seconds not between 30 and 600 then
  raise exception 'Invalid execution worker claim' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(0,10081);
 select * into v_capacity from public.astra_execution_capacity where singleton=true for share;
 if not found then raise exception 'Execution capacity configuration unavailable' using errcode='55000'; end if;
 update public.astra_execution_jobs set
  status=case when cancel_requested then 'cancelled' when attempts>=max_attempts then 'failed' else 'queued' end,
  lease_owner=null,lease_token=null,lease_expires_at=null,
  error_code=case when cancel_requested then null when attempts>=max_attempts then 'WORKER_LEASE_EXHAUSTED' else null end,
  last_error_code=case when cancel_requested then last_error_code else 'WORKER_LEASE_EXPIRED' end,
  completed_at=case when cancel_requested or attempts>=max_attempts then now() else null end,
  available_at=case when cancel_requested or attempts>=max_attempts then available_at else now()+interval '5 seconds' end,
  updated_at=now()
 where status='running' and lease_expires_at<=now();
 select count(*) into v_active from public.astra_execution_jobs where status='running' and lease_expires_at>now();
 select count(*) into v_browser from public.astra_execution_jobs where status='running' and resource_class='browser' and lease_expires_at>now();
 if v_active>=v_capacity.max_active_global then return null; end if;
 select j.* into v_job from public.astra_execution_jobs j
 left join public.astra_execution_user_fairness f on f.user_id=j.user_id
 where j.status='queued' and not j.cancel_requested and j.available_at<=now() and j.attempts<j.max_attempts
 and (j.resource_class<>'browser' or v_browser<v_capacity.max_active_browser)
 and not exists(select 1 from public.astra_execution_jobs a where a.user_id=j.user_id and a.status='running' and a.lease_expires_at>now())
 order by f.last_claimed_at nulls first,j.available_at,j.created_at
 limit 1 for update of j skip locked;
 if not found then return null; end if;
 update public.astra_execution_jobs set status='running',attempts=attempts+1,lease_owner=trim(p_worker_id),
  lease_token=gen_random_uuid(),lease_expires_at=now()+make_interval(secs=>p_lease_seconds),
  heartbeat_at=now(),updated_at=now() where id=v_job.id returning * into v_job;
 insert into public.astra_execution_user_fairness(user_id,last_claimed_at,jobs_claimed)
 values(v_job.user_id,now(),1)
 on conflict(user_id) do update set last_claimed_at=excluded.last_claimed_at,jobs_claimed=public.astra_execution_user_fairness.jobs_claimed+1;
 return to_jsonb(v_job);
end $$;

create or replace function public.astra_heartbeat_execution_job(p_job_id uuid,p_lease_token uuid,p_lease_seconds integer default 120)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_lease_seconds not between 30 and 600 then raise exception 'Invalid execution lease duration' using errcode='22023'; end if;
 update public.astra_execution_jobs set heartbeat_at=now(),
  lease_expires_at=case when cancel_requested then lease_expires_at else now()+make_interval(secs=>p_lease_seconds) end,
  updated_at=now()
 where id=p_job_id and status='running' and lease_token=p_lease_token and lease_expires_at>now();
 return found;
end $$;

create or replace function public.astra_finish_execution_job(p_job_id uuid,p_lease_token uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_result is null or jsonb_typeof(p_result)<>'object' or pg_column_size(p_result)>8192 then
  raise exception 'Invalid execution result metadata' using errcode='22023';
 end if;
 update public.astra_execution_jobs set status='succeeded',result=p_result,error_code=null,
  lease_owner=null,lease_token=null,lease_expires_at=null,completed_at=now(),updated_at=now()
 where id=p_job_id and status='running' and lease_token=p_lease_token and lease_expires_at>now() and not cancel_requested;
 return found;
end $$;

create or replace function public.astra_fail_execution_job(p_job_id uuid,p_lease_token uuid,p_error_code text,p_retryable boolean default true)
returns text language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare v_job public.astra_execution_jobs; v_status text;
begin
 if p_error_code is null or p_error_code !~ '^[A-Z][A-Z0-9_]{1,63}$' then raise exception 'Invalid execution error code' using errcode='22023'; end if;
 select * into v_job from public.astra_execution_jobs where id=p_job_id and status='running' and lease_token=p_lease_token and lease_expires_at>now() for update;
 if not found then return 'lease_lost'; end if;
 v_status:=case when v_job.cancel_requested then 'cancelled' when p_retryable and v_job.attempts<v_job.max_attempts then 'queued' else 'failed' end;
 update public.astra_execution_jobs set status=v_status,
  available_at=case when v_status='queued' then now()+make_interval(secs=>least(900,15*(2^greatest(0,attempts-1))::integer)) else available_at end,
  lease_owner=null,lease_token=null,lease_expires_at=null,
  error_code=case when v_status='failed' then p_error_code else null end,last_error_code=p_error_code,
  completed_at=case when v_status in ('failed','cancelled') then now() else null end,updated_at=now()
 where id=p_job_id;
 return v_status;
end $$;

create or replace function public.astra_cancel_execution_job(p_job_id uuid,p_user_id uuid)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
begin
 update public.astra_execution_jobs set
  status=case when status='queued' then 'cancelled' else status end,
  cancel_requested=case when status='running' then true else cancel_requested end,
  completed_at=case when status='queued' then now() else completed_at end,updated_at=now()
 where id=p_job_id and user_id=p_user_id and status in ('queued','running');
 return found;
end $$;

revoke all on function public.astra_enqueue_execution_job(uuid,text,jsonb,text) from public,anon,authenticated;
revoke all on function public.astra_claim_execution_job(text,integer) from public,anon,authenticated;
revoke all on function public.astra_heartbeat_execution_job(uuid,uuid,integer) from public,anon,authenticated;
revoke all on function public.astra_finish_execution_job(uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.astra_fail_execution_job(uuid,uuid,text,boolean) from public,anon,authenticated;
revoke all on function public.astra_cancel_execution_job(uuid,uuid) from public,anon,authenticated;
grant execute on function public.astra_enqueue_execution_job(uuid,text,jsonb,text) to service_role;
grant execute on function public.astra_claim_execution_job(text,integer) to service_role;
grant execute on function public.astra_heartbeat_execution_job(uuid,uuid,integer) to service_role;
grant execute on function public.astra_finish_execution_job(uuid,uuid,jsonb) to service_role;
grant execute on function public.astra_fail_execution_job(uuid,uuid,text,boolean) to service_role;
grant execute on function public.astra_cancel_execution_job(uuid,uuid) to service_role;

comment on table public.astra_execution_jobs is 'Durable ASTRA build/test admission queue. Job execution is disabled until an isolated runner is configured and capacity is measured.';
comment on table public.astra_execution_artifacts is 'Private source artifact metadata. Object bytes live in the private astra-execution-sources Storage bucket.';

 or coalesce(p_payload->>'manifest_sha256','') !~ '^[a-f0-9]{64}
  raise exception 'Unsupported ASTRA execution artifact reference' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,0));
 perform pg_advisory_xact_lock(0,10081);
 select * into v_job from public.astra_execution_jobs where user_id=p_user_id and idempotency_key=p_idempotency_key for update;
 if found then
  if v_job.task_type<>p_task_type or v_job.payload<>p_payload then
   raise exception 'Execution idempotency key reused with different payload' using errcode='22023';
  end if;
  return to_jsonb(v_job);
 end if;
 select * into v_artifact from public.astra_execution_artifacts
  where id=(p_payload->>'artifact_id')::uuid and user_id=p_user_id and status='ready' for share;
 if not found or v_artifact.manifest_sha256<>p_payload->>'manifest_sha256'
 or v_artifact.target<>p_payload->>'target' or v_artifact.toolchain<>p_payload->>'toolchain' then
  raise exception 'Execution source artifact is missing or does not belong to this user' using errcode='42501';
 end if;
 select * into v_capacity from public.astra_execution_capacity where singleton=true;
 if not found then raise exception 'Execution capacity configuration unavailable' using errcode='55000'; end if;
 if (select count(*) from public.astra_execution_jobs where user_id=p_user_id and status='queued')>=v_capacity.max_pending_per_user then
  raise exception 'Per-user pending execution limit reached' using errcode='54000';
 end if;
 if (select count(*) from public.astra_execution_jobs where status in ('queued','running'))>=v_capacity.max_pending_global then
  raise exception 'ASTRA execution queue is full' using errcode='54000';
 end if;
 insert into public.astra_execution_jobs(user_id,artifact_id,task_type,resource_class,payload,idempotency_key)
 values(p_user_id,v_artifact.id,p_task_type,case when p_task_type='browser_test' then 'browser' else 'cpu' end,p_payload,p_idempotency_key)
 returning * into v_job;
 return to_jsonb(v_job);
end $$;

create or replace function public.astra_claim_execution_job(p_worker_id text,p_lease_seconds integer default 120)
returns jsonb language plpgsql security invoker
set search_path=pg_catalog,public,pg_temp as $$
declare v_job public.astra_execution_jobs; v_capacity public.astra_execution_capacity; v_active integer; v_browser integer;
begin
 if p_worker_id is null or char_length(trim(p_worker_id)) not between 1 and 100
 or p_lease_seconds is null or p_lease_seconds not between 30 and 600 then
  raise exception 'Invalid execution worker claim' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(0,10081);
 select * into v_capacity from public.astra_execution_capacity where singleton=true for share;
 if not found then raise exception 'Execution capacity configuration unavailable' using errcode='55000'; end if;
 update public.astra_execution_jobs set
  status=case when cancel_requested then 'cancelled' when attempts>=max_attempts then 'failed' else 'queued' end,
  lease_owner=null,lease_token=null,lease_expires_at=null,
  error_code=case when cancel_requested then null when attempts>=max_attempts then 'WORKER_LEASE_EXHAUSTED' else null end,
  last_error_code=case when cancel_requested then last_error_code else 'WORKER_LEASE_EXPIRED' end,
  completed_at=case when cancel_requested or attempts>=max_attempts then now() else null end,
  available_at=case when cancel_requested or attempts>=max_attempts then available_at else now()+interval '5 seconds' end,
  updated_at=now()
 where status='running' and lease_expires_at<=now();
 select count(*) into v_active from public.astra_execution_jobs where status='running' and lease_expires_at>now();
 select count(*) into v_browser from public.astra_execution_jobs where status='running' and resource_class='browser' and lease_expires_at>now();
 if v_active>=v_capacity.max_active_global then return null; end if;
 select j.* into v_job from public.astra_execution_jobs j
 left join public.astra_execution_user_fairness f on f.user_id=j.user_id
 where j.status='queued' and not j.cancel_requested and j.available_at<=now() and j.attempts<j.max_attempts
 and (j.resource_class<>'browser' or v_browser<v_capacity.max_active_browser)
 and not exists(select 1 from public.astra_execution_jobs a where a.user_id=j.user_id and a.status='running' and a.lease_expires_at>now())
 order by f.last_claimed_at nulls first,j.available_at,j.created_at
 limit 1 for update of j skip locked;
 if not found then return null; end if;
 update public.astra_execution_jobs set status='running',attempts=attempts+1,lease_owner=trim(p_worker_id),
  lease_token=gen_random_uuid(),lease_expires_at=now()+make_interval(secs=>p_lease_seconds),
  heartbeat_at=now(),updated_at=now() where id=v_job.id returning * into v_job;
 insert into public.astra_execution_user_fairness(user_id,last_claimed_at,jobs_claimed)
 values(v_job.user_id,now(),1)
 on conflict(user_id) do update set last_claimed_at=excluded.last_claimed_at,jobs_claimed=public.astra_execution_user_fairness.jobs_claimed+1;
 return to_jsonb(v_job);
end $$;

create or replace function public.astra_heartbeat_execution_job(p_job_id uuid,p_lease_token uuid,p_lease_seconds integer default 120)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_lease_seconds not between 30 and 600 then raise exception 'Invalid execution lease duration' using errcode='22023'; end if;
 update public.astra_execution_jobs set heartbeat_at=now(),
  lease_expires_at=case when cancel_requested then lease_expires_at else now()+make_interval(secs=>p_lease_seconds) end,
  updated_at=now()
 where id=p_job_id and status='running' and lease_token=p_lease_token and lease_expires_at>now();
 return found;
end $$;

create or replace function public.astra_finish_execution_job(p_job_id uuid,p_lease_token uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_result is null or jsonb_typeof(p_result)<>'object' or pg_column_size(p_result)>8192 then
  raise exception 'Invalid execution result metadata' using errcode='22023';
 end if;
 update public.astra_execution_jobs set status='succeeded',result=p_result,error_code=null,
  lease_owner=null,lease_token=null,lease_expires_at=null,completed_at=now(),updated_at=now()
 where id=p_job_id and status='running' and lease_token=p_lease_token and lease_expires_at>now() and not cancel_requested;
 return found;
end $$;

create or replace function public.astra_fail_execution_job(p_job_id uuid,p_lease_token uuid,p_error_code text,p_retryable boolean default true)
returns text language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare v_job public.astra_execution_jobs; v_status text;
begin
 if p_error_code is null or p_error_code !~ '^[A-Z][A-Z0-9_]{1,63}$' then raise exception 'Invalid execution error code' using errcode='22023'; end if;
 select * into v_job from public.astra_execution_jobs where id=p_job_id and status='running' and lease_token=p_lease_token and lease_expires_at>now() for update;
 if not found then return 'lease_lost'; end if;
 v_status:=case when v_job.cancel_requested then 'cancelled' when p_retryable and v_job.attempts<v_job.max_attempts then 'queued' else 'failed' end;
 update public.astra_execution_jobs set status=v_status,
  available_at=case when v_status='queued' then now()+make_interval(secs=>least(900,15*(2^greatest(0,attempts-1))::integer)) else available_at end,
  lease_owner=null,lease_token=null,lease_expires_at=null,
  error_code=case when v_status='failed' then p_error_code else null end,last_error_code=p_error_code,
  completed_at=case when v_status in ('failed','cancelled') then now() else null end,updated_at=now()
 where id=p_job_id;
 return v_status;
end $$;

create or replace function public.astra_cancel_execution_job(p_job_id uuid,p_user_id uuid)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
begin
 update public.astra_execution_jobs set
  status=case when status='queued' then 'cancelled' else status end,
  cancel_requested=case when status='running' then true else cancel_requested end,
  completed_at=case when status='queued' then now() else completed_at end,updated_at=now()
 where id=p_job_id and user_id=p_user_id and status in ('queued','running');
 return found;
end $$;

revoke all on function public.astra_enqueue_execution_job(uuid,text,jsonb,text) from public,anon,authenticated;
revoke all on function public.astra_claim_execution_job(text,integer) from public,anon,authenticated;
revoke all on function public.astra_heartbeat_execution_job(uuid,uuid,integer) from public,anon,authenticated;
revoke all on function public.astra_finish_execution_job(uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.astra_fail_execution_job(uuid,uuid,text,boolean) from public,anon,authenticated;
revoke all on function public.astra_cancel_execution_job(uuid,uuid) from public,anon,authenticated;
grant execute on function public.astra_enqueue_execution_job(uuid,text,jsonb,text) to service_role;
grant execute on function public.astra_claim_execution_job(text,integer) to service_role;
grant execute on function public.astra_heartbeat_execution_job(uuid,uuid,integer) to service_role;
grant execute on function public.astra_finish_execution_job(uuid,uuid,jsonb) to service_role;
grant execute on function public.astra_fail_execution_job(uuid,uuid,text,boolean) to service_role;
grant execute on function public.astra_cancel_execution_job(uuid,uuid) to service_role;

comment on table public.astra_execution_jobs is 'Durable ASTRA build/test admission queue. Job execution is disabled until an isolated runner is configured and capacity is measured.';
comment on table public.astra_execution_artifacts is 'Private source artifact metadata. Object bytes live in the private astra-execution-sources Storage bucket.';

 or coalesce(p_payload->>'target','') not in ('node','web')
 or coalesce(p_payload->>'toolchain','') not in ('node22','node22-vite','node22-typescript','static-web')
 or (p_task_type='browser_test' and coalesce(p_payload->>'target','')<>'web') then
  raise exception 'Unsupported ASTRA execution artifact reference' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,0));
 perform pg_advisory_xact_lock(0,10081);
 select * into v_job from public.astra_execution_jobs where user_id=p_user_id and idempotency_key=p_idempotency_key for update;
 if found then
  if v_job.task_type<>p_task_type or v_job.payload<>p_payload then
   raise exception 'Execution idempotency key reused with different payload' using errcode='22023';
  end if;
  return to_jsonb(v_job);
 end if;
 select * into v_artifact from public.astra_execution_artifacts
  where id=(p_payload->>'artifact_id')::uuid and user_id=p_user_id and status='ready' for share;
 if not found or v_artifact.manifest_sha256<>p_payload->>'manifest_sha256'
 or v_artifact.target<>p_payload->>'target' or v_artifact.toolchain<>p_payload->>'toolchain' then
  raise exception 'Execution source artifact is missing or does not belong to this user' using errcode='42501';
 end if;
 select * into v_capacity from public.astra_execution_capacity where singleton=true;
 if not found then raise exception 'Execution capacity configuration unavailable' using errcode='55000'; end if;
 if (select count(*) from public.astra_execution_jobs where user_id=p_user_id and status='queued')>=v_capacity.max_pending_per_user then
  raise exception 'Per-user pending execution limit reached' using errcode='54000';
 end if;
 if (select count(*) from public.astra_execution_jobs where status in ('queued','running'))>=v_capacity.max_pending_global then
  raise exception 'ASTRA execution queue is full' using errcode='54000';
 end if;
 insert into public.astra_execution_jobs(user_id,artifact_id,task_type,resource_class,payload,idempotency_key)
 values(p_user_id,v_artifact.id,p_task_type,case when p_task_type='browser_test' then 'browser' else 'cpu' end,p_payload,p_idempotency_key)
 returning * into v_job;
 return to_jsonb(v_job);
end $$;

create or replace function public.astra_claim_execution_job(p_worker_id text,p_lease_seconds integer default 120)
returns jsonb language plpgsql security invoker
set search_path=pg_catalog,public,pg_temp as $$
declare v_job public.astra_execution_jobs; v_capacity public.astra_execution_capacity; v_active integer; v_browser integer;
begin
 if p_worker_id is null or char_length(trim(p_worker_id)) not between 1 and 100
 or p_lease_seconds is null or p_lease_seconds not between 30 and 600 then
  raise exception 'Invalid execution worker claim' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(0,10081);
 select * into v_capacity from public.astra_execution_capacity where singleton=true for share;
 if not found then raise exception 'Execution capacity configuration unavailable' using errcode='55000'; end if;
 update public.astra_execution_jobs set
  status=case when cancel_requested then 'cancelled' when attempts>=max_attempts then 'failed' else 'queued' end,
  lease_owner=null,lease_token=null,lease_expires_at=null,
  error_code=case when cancel_requested then null when attempts>=max_attempts then 'WORKER_LEASE_EXHAUSTED' else null end,
  last_error_code=case when cancel_requested then last_error_code else 'WORKER_LEASE_EXPIRED' end,
  completed_at=case when cancel_requested or attempts>=max_attempts then now() else null end,
  available_at=case when cancel_requested or attempts>=max_attempts then available_at else now()+interval '5 seconds' end,
  updated_at=now()
 where status='running' and lease_expires_at<=now();
 select count(*) into v_active from public.astra_execution_jobs where status='running' and lease_expires_at>now();
 select count(*) into v_browser from public.astra_execution_jobs where status='running' and resource_class='browser' and lease_expires_at>now();
 if v_active>=v_capacity.max_active_global then return null; end if;
 select j.* into v_job from public.astra_execution_jobs j
 left join public.astra_execution_user_fairness f on f.user_id=j.user_id
 where j.status='queued' and not j.cancel_requested and j.available_at<=now() and j.attempts<j.max_attempts
 and (j.resource_class<>'browser' or v_browser<v_capacity.max_active_browser)
 and not exists(select 1 from public.astra_execution_jobs a where a.user_id=j.user_id and a.status='running' and a.lease_expires_at>now())
 order by f.last_claimed_at nulls first,j.available_at,j.created_at
 limit 1 for update of j skip locked;
 if not found then return null; end if;
 update public.astra_execution_jobs set status='running',attempts=attempts+1,lease_owner=trim(p_worker_id),
  lease_token=gen_random_uuid(),lease_expires_at=now()+make_interval(secs=>p_lease_seconds),
  heartbeat_at=now(),updated_at=now() where id=v_job.id returning * into v_job;
 insert into public.astra_execution_user_fairness(user_id,last_claimed_at,jobs_claimed)
 values(v_job.user_id,now(),1)
 on conflict(user_id) do update set last_claimed_at=excluded.last_claimed_at,jobs_claimed=public.astra_execution_user_fairness.jobs_claimed+1;
 return to_jsonb(v_job);
end $$;

create or replace function public.astra_heartbeat_execution_job(p_job_id uuid,p_lease_token uuid,p_lease_seconds integer default 120)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_lease_seconds not between 30 and 600 then raise exception 'Invalid execution lease duration' using errcode='22023'; end if;
 update public.astra_execution_jobs set heartbeat_at=now(),
  lease_expires_at=case when cancel_requested then lease_expires_at else now()+make_interval(secs=>p_lease_seconds) end,
  updated_at=now()
 where id=p_job_id and status='running' and lease_token=p_lease_token and lease_expires_at>now();
 return found;
end $$;

create or replace function public.astra_finish_execution_job(p_job_id uuid,p_lease_token uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_result is null or jsonb_typeof(p_result)<>'object' or pg_column_size(p_result)>8192 then
  raise exception 'Invalid execution result metadata' using errcode='22023';
 end if;
 update public.astra_execution_jobs set status='succeeded',result=p_result,error_code=null,
  lease_owner=null,lease_token=null,lease_expires_at=null,completed_at=now(),updated_at=now()
 where id=p_job_id and status='running' and lease_token=p_lease_token and lease_expires_at>now() and not cancel_requested;
 return found;
end $$;

create or replace function public.astra_fail_execution_job(p_job_id uuid,p_lease_token uuid,p_error_code text,p_retryable boolean default true)
returns text language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare v_job public.astra_execution_jobs; v_status text;
begin
 if p_error_code is null or p_error_code !~ '^[A-Z][A-Z0-9_]{1,63}$' then raise exception 'Invalid execution error code' using errcode='22023'; end if;
 select * into v_job from public.astra_execution_jobs where id=p_job_id and status='running' and lease_token=p_lease_token and lease_expires_at>now() for update;
 if not found then return 'lease_lost'; end if;
 v_status:=case when v_job.cancel_requested then 'cancelled' when p_retryable and v_job.attempts<v_job.max_attempts then 'queued' else 'failed' end;
 update public.astra_execution_jobs set status=v_status,
  available_at=case when v_status='queued' then now()+make_interval(secs=>least(900,15*(2^greatest(0,attempts-1))::integer)) else available_at end,
  lease_owner=null,lease_token=null,lease_expires_at=null,
  error_code=case when v_status='failed' then p_error_code else null end,last_error_code=p_error_code,
  completed_at=case when v_status in ('failed','cancelled') then now() else null end,updated_at=now()
 where id=p_job_id;
 return v_status;
end $$;

create or replace function public.astra_cancel_execution_job(p_job_id uuid,p_user_id uuid)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
begin
 update public.astra_execution_jobs set
  status=case when status='queued' then 'cancelled' else status end,
  cancel_requested=case when status='running' then true else cancel_requested end,
  completed_at=case when status='queued' then now() else completed_at end,updated_at=now()
 where id=p_job_id and user_id=p_user_id and status in ('queued','running');
 return found;
end $$;

revoke all on function public.astra_enqueue_execution_job(uuid,text,jsonb,text) from public,anon,authenticated;
revoke all on function public.astra_claim_execution_job(text,integer) from public,anon,authenticated;
revoke all on function public.astra_heartbeat_execution_job(uuid,uuid,integer) from public,anon,authenticated;
revoke all on function public.astra_finish_execution_job(uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.astra_fail_execution_job(uuid,uuid,text,boolean) from public,anon,authenticated;
revoke all on function public.astra_cancel_execution_job(uuid,uuid) from public,anon,authenticated;
grant execute on function public.astra_enqueue_execution_job(uuid,text,jsonb,text) to service_role;
grant execute on function public.astra_claim_execution_job(text,integer) to service_role;
grant execute on function public.astra_heartbeat_execution_job(uuid,uuid,integer) to service_role;
grant execute on function public.astra_finish_execution_job(uuid,uuid,jsonb) to service_role;
grant execute on function public.astra_fail_execution_job(uuid,uuid,text,boolean) to service_role;
grant execute on function public.astra_cancel_execution_job(uuid,uuid) to service_role;

comment on table public.astra_execution_jobs is 'Durable ASTRA build/test admission queue. Job execution is disabled until an isolated runner is configured and capacity is measured.';
comment on table public.astra_execution_artifacts is 'Private source artifact metadata. Object bytes live in the private astra-execution-sources Storage bucket.';
