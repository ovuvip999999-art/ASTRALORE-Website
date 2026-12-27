-- Retire shared inference admission and global AI request throttling.
-- Keep account-scoped request abuse protection and the separate per-account
-- Nova Stars ledger. This is forward-only; historical migrations are untouched.

create or replace function public.astra_consume_ai_request_capacity()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_minute timestamptz := date_trunc('minute', v_now);
  v_day timestamptz := date_trunc('day', v_now at time zone 'UTC') at time zone 'UTC';
  v_count integer;
  v_retry integer;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;

  insert into private.astra_ai_request_buckets(bucket_key, window_start, request_count)
  values ('user-minute:' || v_user::text, v_minute, 1)
  on conflict (bucket_key) do update
    set window_start = excluded.window_start,
        request_count = case
          when private.astra_ai_request_buckets.window_start = excluded.window_start
            then private.astra_ai_request_buckets.request_count + 1
          else 1
        end,
        updated_at = v_now
  returning request_count into v_count;

  if v_count > 20 then
    v_retry := greatest(1, ceil(extract(epoch from (v_minute + interval '1 minute' - v_now)))::integer);
    return jsonb_build_object('allowed', false, 'scope', 'account', 'retry_after_seconds', v_retry);
  end if;

  insert into private.astra_ai_request_buckets(bucket_key, window_start, request_count)
  values ('user-day:' || v_user::text, v_day, 1)
  on conflict (bucket_key) do update
    set window_start = excluded.window_start,
        request_count = case
          when private.astra_ai_request_buckets.window_start = excluded.window_start
            then private.astra_ai_request_buckets.request_count + 1
          else 1
        end,
        updated_at = v_now
  returning request_count into v_count;

  if v_count > 400 then
    v_retry := greatest(1, ceil(extract(epoch from (v_day + interval '1 day' - v_now)))::integer);
    return jsonb_build_object('allowed', false, 'scope', 'account', 'retry_after_seconds', v_retry);
  end if;

  return jsonb_build_object('allowed', true);
end;
$$;

-- Remove the legacy shared counter row while retaining account buckets.
delete from private.astra_ai_request_buckets where bucket_key = 'global-minute';

-- Drop only the obsolete text-inference queue. Other application queues,
-- including generation jobs and durable execution jobs, are intentionally kept.
drop function if exists public.astra_acquire_ai_inference_slot(uuid, integer);
drop function if exists public.astra_renew_ai_inference_slot(uuid, uuid, integer);
drop function if exists public.astra_release_ai_inference_slot(uuid, uuid);
drop table if exists private.astra_ai_inference_queue;
