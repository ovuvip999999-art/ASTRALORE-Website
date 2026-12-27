-- Give each account a full 24-hour cooldown after consuming its 400th request.
-- The 400th request is allowed; subsequent requests are denied until cooldown expiry.
-- The minute-level per-account abuse guard remains independent.

alter table private.astra_ai_request_buckets
  add column if not exists cooldown_until timestamptz;

-- Discard stale counters from prior UTC days; their old daily allowance
-- would already have reset under the previous policy.
update private.astra_ai_request_buckets
   set window_start = clock_timestamp(),
       request_count = 0,
       cooldown_until = null,
       updated_at = clock_timestamp()
 where bucket_key like 'user-day:%'
   and window_start < (date_trunc('day', clock_timestamp() at time zone 'UTC') at time zone 'UTC');

-- Accounts already exhausted in the current UTC day receive a full cooldown
-- from migration time, since the exact historical exhaustion time is unknown.
update private.astra_ai_request_buckets
   set cooldown_until = clock_timestamp() + interval '24 hours',
       updated_at = clock_timestamp()
 where bucket_key like 'user-day:%'
   and request_count >= 400
   and cooldown_until is null;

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
  v_count integer;
  v_retry integer;
  v_day_bucket private.astra_ai_request_buckets%rowtype;
  v_day_exists boolean := false;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;

  -- Serialize this account's daily/cooldown transition only.
  perform pg_advisory_xact_lock(hashtext(v_user::text), 20482);

  select *
    into v_day_bucket
    from private.astra_ai_request_buckets
   where bucket_key = 'user-day:' || v_user::text
   for update;
  v_day_exists := found;

  if v_day_exists and v_day_bucket.cooldown_until is not null
     and v_day_bucket.cooldown_until > v_now then
    v_retry := greatest(1, ceil(extract(epoch from (v_day_bucket.cooldown_until - v_now)))::integer);
    return jsonb_build_object(
      'allowed', false, 'scope', 'account',
      'retry_after_seconds', v_retry,
      'cooldown_until', v_day_bucket.cooldown_until
    );
  end if;

  if v_day_exists and v_day_bucket.cooldown_until is not null
     and v_day_bucket.cooldown_until <= v_now then
    -- Cooldown expired: restore the full 400-request allowance.
    update private.astra_ai_request_buckets
       set window_start = v_now,
           request_count = 0,
           cooldown_until = null,
           updated_at = v_now
     where bucket_key = 'user-day:' || v_user::text
     returning * into v_day_bucket;
  elsif v_day_exists and v_day_bucket.request_count >= 400 then
    -- Defensive recovery for any legacy/exhausted row without a cooldown.
    update private.astra_ai_request_buckets
       set cooldown_until = v_now + interval '24 hours',
           updated_at = v_now
     where bucket_key = 'user-day:' || v_user::text
     returning * into v_day_bucket;
    return jsonb_build_object(
      'allowed', false, 'scope', 'account',
      'retry_after_seconds', 86400,
      'cooldown_until', v_day_bucket.cooldown_until
    );
  end if;

  -- Independent per-account minute protection (20 requests/minute).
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

  if not v_day_exists then
    insert into private.astra_ai_request_buckets(bucket_key, window_start, request_count)
    values ('user-day:' || v_user::text, v_now, 1)
    returning * into v_day_bucket;
  else
    update private.astra_ai_request_buckets
       set request_count = request_count + 1,
           cooldown_until = case
             when request_count + 1 >= 400 then v_now + interval '24 hours'
             else null
           end,
           window_start = case
             when request_count + 1 >= 400 then v_now
             else window_start
           end,
           updated_at = v_now
     where bucket_key = 'user-day:' || v_user::text
     returning * into v_day_bucket;
  end if;

  -- The 400th request is accepted; the cooldown blocks the next request.
  return jsonb_build_object(
    'allowed', true,
    'daily_requests_remaining', greatest(0, 400 - v_day_bucket.request_count),
    'cooldown_until', v_day_bucket.cooldown_until
  );
end;
$$;
