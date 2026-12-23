-- Persist bounded, redacted build/test output for Nova's repair loop.
drop function if exists public.astra_fail_execution_job(uuid, uuid, text, boolean, jsonb);
drop function if exists public.astra_fail_execution_job(uuid, uuid, text, boolean);
create function public.astra_fail_execution_job(
  p_job_id uuid, p_lease_token uuid, p_error_code text,
  p_retryable boolean default true, p_diagnostics jsonb default '{}'::jsonb
)
returns text language plpgsql
set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare
  j public.astra_execution_jobs;
  s text;
  safe_diagnostics jsonb := coalesce(p_diagnostics, '{}'::jsonb);
  safe_result jsonb;
begin
  if coalesce(p_error_code, '') !~ '^[A-Z][A-Z0-9_]{1,63}$' then
    raise exception 'Invalid error code' using errcode = '22023';
  end if;
  if jsonb_typeof(safe_diagnostics) <> 'object' then
    raise exception 'Invalid execution diagnostics' using errcode = '22023';
  end if;
  safe_result := jsonb_build_object('diagnostics', safe_diagnostics);
  if pg_column_size(safe_diagnostics) > 6500 or pg_column_size(safe_result) > 8192 then
    raise exception 'Execution diagnostics exceed the storage limit' using errcode = '22023';
  end if;
  select * into j from public.astra_execution_jobs
  where id = p_job_id and status = 'running' and lease_token = p_lease_token and lease_expires_at > now()
  for update;
  if not found then return 'lease_lost'; end if;
  s := case when j.cancel_requested then 'cancelled'
            when p_retryable and j.attempts < j.max_attempts then 'queued'
            else 'failed' end;
  update public.astra_execution_jobs
  set status = s,
      available_at = case when s = 'queued' then now() + make_interval(secs => least(900, 15 * (2 ^ greatest(0, attempts - 1))::integer)) else available_at end,
      lease_owner = null, lease_token = null, lease_expires_at = null,
      error_code = case when s = 'failed' then p_error_code else null end,
      last_error_code = p_error_code, result = safe_result,
      completed_at = case when s in ('failed', 'cancelled') then now() else null end,
      updated_at = now()
  where id = p_job_id;
  return s;
end
$function$;
revoke all on function public.astra_fail_execution_job(uuid, uuid, text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.astra_fail_execution_job(uuid, uuid, text, boolean, jsonb) to service_role;
