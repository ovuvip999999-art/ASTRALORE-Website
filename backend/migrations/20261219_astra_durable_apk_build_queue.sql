-- ASTRA durable APK build queue.
-- This queue records approved source projects and dispatches them asynchronously.
-- It intentionally has no fixed per-user build-count ceiling or global queue-size cap.
-- Compute admission remains the responsibility of the worker fleet and its provider.

create table if not exists public.astra_apk_build_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  repository text not null check (repository = 'ovuvip999999-art/ASTRALORE-Website'),
  branch text not null check (
    char_length(branch) between 8 and 240
    and branch ~ '^astra-project/[A-Za-z0-9._/-]+$'
    and position('..' in branch) = 0
    and position('//' in branch) = 0
  ),
  project_path text not null check (
    char_length(project_path) between 1 and 300
    and project_path ~ '^[A-Za-z0-9._/-]+$'
    and left(project_path, 1) <> '/'
    and right(project_path, 1) <> '/'
    and position('..' in project_path) = 0
    and position('//' in project_path) = 0
  ),
  source_commit_sha text not null check (source_commit_sha ~ '^[0-9a-f]{40}$'),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 128),
  status text not null default 'queued'
    check (status in ('queued','dispatching','dispatched','running','succeeded','failed','cancelled')),
  attempts integer not null default 0 check (attempts between 0 and 8),
  max_attempts integer not null default 8 check (max_attempts = 8),
  available_at timestamptz not null default now(),
  dispatch_lease_token uuid,
  dispatch_lease_expires_at timestamptz,
  github_run_id bigint,
  github_run_url text,
  error_code text check (error_code is null or error_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  last_error_code text check (last_error_code is null or last_error_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  dispatched_at timestamptz,
  completed_at timestamptz,
  constraint astra_apk_build_idempotency_unique unique (user_id, idempotency_key),
  constraint astra_apk_build_lease_consistency check (
    (status = 'dispatching' and dispatch_lease_token is not null and dispatch_lease_expires_at is not null)
    or (status <> 'dispatching' and dispatch_lease_token is null and dispatch_lease_expires_at is null)
  ),
  constraint astra_apk_build_terminal_time check (
    (status in ('succeeded','failed','cancelled') and completed_at is not null)
    or (status not in ('succeeded','failed','cancelled') and completed_at is null)
  )
);

create index if not exists astra_apk_build_queue_idx
  on public.astra_apk_build_jobs (available_at, created_at)
  where status = 'queued';
create index if not exists astra_apk_build_user_history_idx
  on public.astra_apk_build_jobs (user_id, created_at desc);
create index if not exists astra_apk_build_dispatch_lease_idx
  on public.astra_apk_build_jobs (dispatch_lease_expires_at)
  where status = 'dispatching';
create index if not exists astra_apk_build_dispatched_idx
  on public.astra_apk_build_jobs (dispatched_at)
  where status in ('dispatched','running');

alter table public.astra_apk_build_jobs enable row level security;
drop policy if exists "Users can read their own APK build jobs" on public.astra_apk_build_jobs;
create policy "Users can read their own APK build jobs"
  on public.astra_apk_build_jobs for select to authenticated
  using (auth.uid() = user_id);
revoke all on public.astra_apk_build_jobs from public, anon, authenticated;
grant select on public.astra_apk_build_jobs to authenticated;
grant select, insert, update on public.astra_apk_build_jobs to service_role;

create or replace function public.astra_enqueue_apk_build_job(
  p_user_id uuid,
  p_repository text,
  p_branch text,
  p_project_path text,
  p_source_commit_sha text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_job public.astra_apk_build_jobs;
begin
  if p_user_id is null
     or p_repository is distinct from 'ovuvip999999-art/ASTRALORE-Website'
     or p_branch is null or char_length(p_branch) not between 8 and 240
     or p_branch !~ '^astra-project/[A-Za-z0-9._/-]+$'
     or position('..' in p_branch) > 0 or position('//' in p_branch) > 0
     or p_project_path is null or char_length(p_project_path) not between 1 and 300
     or p_project_path !~ '^[A-Za-z0-9._/-]+$'
     or left(p_project_path,1) = '/' or right(p_project_path,1) = '/'
     or position('..' in p_project_path) > 0 or position('//' in p_project_path) > 0
     or p_source_commit_sha is null or p_source_commit_sha !~ '^[0-9a-f]{40}$'
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then
    raise exception 'Invalid APK build queue request' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  select * into v_job from public.astra_apk_build_jobs
    where user_id = p_user_id and idempotency_key = p_idempotency_key for update;
  if found then
    if v_job.repository <> p_repository or v_job.branch <> p_branch
       or v_job.project_path <> p_project_path or v_job.source_commit_sha <> p_source_commit_sha then
      raise exception 'APK build idempotency key was reused for different source' using errcode = '22023';
    end if;
    return to_jsonb(v_job);
  end if;

  insert into public.astra_apk_build_jobs
    (user_id, repository, branch, project_path, source_commit_sha, idempotency_key)
  values (p_user_id, p_repository, p_branch, p_project_path, p_source_commit_sha, p_idempotency_key)
  returning * into v_job;
  return to_jsonb(v_job);
end;
$$;

create or replace function public.astra_claim_next_apk_build_job(
  p_dispatcher_id text,
  p_lease_seconds integer default 120
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_job public.astra_apk_build_jobs;
begin
  if p_dispatcher_id is null or char_length(trim(p_dispatcher_id)) not between 1 and 100
     or p_lease_seconds is null or p_lease_seconds not between 30 and 600 then
    raise exception 'Invalid APK dispatcher claim' using errcode = '22023';
  end if;

  update public.astra_apk_build_jobs
    set status = case when attempts >= max_attempts then 'failed' else 'queued' end,
        dispatch_lease_token = null,
        dispatch_lease_expires_at = null,
        error_code = case when attempts >= max_attempts then 'DISPATCH_LEASE_EXHAUSTED' else null end,
        last_error_code = 'DISPATCH_LEASE_EXPIRED',
        completed_at = case when attempts >= max_attempts then now() else null end,
        available_at = case when attempts >= max_attempts then available_at else now() end,
        updated_at = now()
    where status = 'dispatching' and dispatch_lease_expires_at < now();

  select j.* into v_job
    from public.astra_apk_build_jobs j
    where j.status = 'queued' and j.available_at <= now()
      and j.attempts < j.max_attempts
    order by
      (select max(previous.dispatched_at)
         from public.astra_apk_build_jobs previous
        where previous.user_id = j.user_id) nulls first,
      j.available_at, j.created_at
    limit 1
    for update skip locked;
  if not found then return null; end if;

  update public.astra_apk_build_jobs
    set status = 'dispatching',
        attempts = attempts + 1,
        dispatch_lease_token = gen_random_uuid(),
        dispatch_lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        updated_at = now()
    where id = v_job.id
    returning * into v_job;
  return to_jsonb(v_job);
end;
$$;

create or replace function public.astra_mark_apk_build_dispatched(
  p_job_id uuid,
  p_lease_token uuid,
  p_github_run_id bigint default null,
  p_github_run_url text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_github_run_id is not null and p_github_run_id <= 0 then
    raise exception 'Invalid GitHub run ID' using errcode = '22023';
  end if;
  if p_github_run_url is not null and (length(p_github_run_url) > 500 or p_github_run_url !~ '^https://github\.com/[^/]+/[^/]+/actions/runs/[0-9]+$') then
    raise exception 'Invalid GitHub run URL' using errcode = '22023';
  end if;
  update public.astra_apk_build_jobs
    set status = 'dispatched', dispatch_lease_token = null,
        dispatch_lease_expires_at = null, dispatched_at = now(),
        github_run_id = coalesce(p_github_run_id, github_run_id),
        github_run_url = coalesce(p_github_run_url, github_run_url),
        error_code = null, updated_at = now()
    where id = p_job_id and status = 'dispatching'
      and dispatch_lease_token = p_lease_token
      and dispatch_lease_expires_at > now();
  return found;
end;
$$;

create or replace function public.astra_fail_apk_build_dispatch(
  p_job_id uuid,
  p_lease_token uuid,
  p_error_code text,
  p_retryable boolean default true
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_job public.astra_apk_build_jobs; v_status text;
begin
  if p_error_code is null or p_error_code !~ '^[A-Z][A-Z0-9_]{1,63}$' then
    raise exception 'Invalid APK dispatch error code' using errcode = '22023';
  end if;
  select * into v_job from public.astra_apk_build_jobs
    where id = p_job_id and status = 'dispatching'
      and dispatch_lease_token = p_lease_token
      and dispatch_lease_expires_at > now()
    for update;
  if not found then return 'lease_lost'; end if;

  v_status := case when p_retryable and v_job.attempts < v_job.max_attempts then 'queued' else 'failed' end;
  update public.astra_apk_build_jobs
    set status = v_status,
        available_at = case when v_status = 'queued'
          then now() + make_interval(secs => least(900, 15 * power(2, greatest(0, attempts - 1))::integer))
          else available_at end,
        dispatch_lease_token = null, dispatch_lease_expires_at = null,
        error_code = case when v_status = 'failed' then p_error_code else null end,
        last_error_code = p_error_code,
        completed_at = case when v_status = 'failed' then now() else null end,
        updated_at = now()
    where id = p_job_id;
  return v_status;
end;
$$;

create or replace function public.astra_update_apk_build_status(
  p_job_id uuid,
  p_user_id uuid,
  p_status text,
  p_github_run_id bigint default null,
  p_github_run_url text default null,
  p_error_code text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_status not in ('dispatched','running','succeeded','failed','cancelled')
     or (p_error_code is not null and p_error_code !~ '^[A-Z][A-Z0-9_]{1,63}$')
     or (p_github_run_url is not null and (length(p_github_run_url) > 500 or p_github_run_url !~ '^https://github\.com/[^/]+/[^/]+/actions/runs/[0-9]+$')) then
    raise exception 'Invalid APK build status update' using errcode = '22023';
  end if;
  update public.astra_apk_build_jobs
    set status = p_status,
        github_run_id = coalesce(p_github_run_id, github_run_id),
        github_run_url = coalesce(p_github_run_url, github_run_url),
        error_code = case when p_status = 'failed' then coalesce(p_error_code, 'BUILD_FAILED') else null end,
        completed_at = case when p_status in ('succeeded','failed','cancelled') then now() else null end,
        updated_at = now()
    where id = p_job_id and user_id = p_user_id
      and status in ('dispatched','running');
  return found;
end;
$$;

revoke all on function public.astra_enqueue_apk_build_job(uuid,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.astra_claim_next_apk_build_job(text,integer) from public, anon, authenticated;
revoke all on function public.astra_mark_apk_build_dispatched(uuid,uuid,bigint,text) from public, anon, authenticated;
revoke all on function public.astra_fail_apk_build_dispatch(uuid,uuid,text,boolean) from public, anon, authenticated;
revoke all on function public.astra_update_apk_build_status(uuid,uuid,text,bigint,text,text) from public, anon, authenticated;
grant execute on function public.astra_enqueue_apk_build_job(uuid,text,text,text,text,text) to service_role;
grant execute on function public.astra_claim_next_apk_build_job(text,integer) to service_role;
grant execute on function public.astra_mark_apk_build_dispatched(uuid,uuid,bigint,text) to service_role;
grant execute on function public.astra_fail_apk_build_dispatch(uuid,uuid,text,boolean) to service_role;
grant execute on function public.astra_update_apk_build_status(uuid,uuid,text,bigint,text,text) to service_role;

comment on table public.astra_apk_build_jobs is
  'Durable, idempotent APK build admission queue. No arbitrary per-user build-count or fixed global queue-size ceiling; execution throughput is limited by the configured build fleet.';
