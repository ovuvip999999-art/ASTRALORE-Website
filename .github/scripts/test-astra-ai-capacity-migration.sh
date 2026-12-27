#!/usr/bin/env bash
set -euo pipefail

: "${ASTRA_TEST_DATABASE_URL:?ASTRA_TEST_DATABASE_URL must point to a disposable PostgreSQL test database}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
do $setup$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end
$setup$;
create extension if not exists pgcrypto;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key);
create or replace function auth.uid()
returns uuid language sql stable
as $fn$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$fn$;
SQL

# Apply the historical definitions, then verify the forward-only retirement.
psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$ROOT/backend/migrations/20261213_astra_ai_public_capacity.sql"
psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$ROOT/backend/migrations/20261213_astra_ai_inference_queue.sql"
psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$ROOT/backend/migrations/20261213_astra_ai_inference_queue_stale_cleanup.sql"
psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$ROOT/backend/migrations/20261227_retire_shared_ai_capacity_and_inference_queue.sql"

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
create or replace function public.test_reset_ai_minute_bucket(p_user uuid)
returns void
language sql
security definer
set search_path = pg_catalog, private
as $fn$
  update private.astra_ai_request_buckets
     set window_start = date_trunc('minute', clock_timestamp()) - interval '1 minute'
   where bucket_key = 'user-minute:' || p_user::text
$fn$;
grant execute on function public.test_reset_ai_minute_bucket(uuid) to authenticated;

insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222')
on conflict do nothing;

set role authenticated;
do $account_limits$
declare
  v_result jsonb;
  v_user uuid := '11111111-1111-4111-8111-111111111111';
  i integer;
begin
  perform set_config('request.jwt.claim.sub', v_user::text, false);
  for i in 1..400 loop
    if i > 1 and mod(i - 1, 20) = 0 then
      perform public.test_reset_ai_minute_bucket(v_user);
    end if;
    v_result := public.astra_consume_ai_request_capacity();
    if v_result->>'allowed' <> 'true' then
      raise exception 'Account request % unexpectedly denied: %', i, v_result;
    end if;
  end loop;

  perform public.test_reset_ai_minute_bucket(v_user);
  v_result := public.astra_consume_ai_request_capacity();
  if v_result->>'allowed' <> 'false' or v_result->>'scope' <> 'account' then
    raise exception 'Per-account daily limit did not reject request 401: %', v_result;
  end if;

  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
  v_result := public.astra_consume_ai_request_capacity();
  if v_result->>'allowed' <> 'true' then
    raise exception 'Account B was affected by account A exhaustion: %', v_result;
  end if;
end
$account_limits$;
reset role;
drop function public.test_reset_ai_minute_bucket(uuid);

do $retirement$
begin
  if to_regclass('private.astra_ai_inference_queue') is not null then
    raise exception 'Obsolete inference queue table still exists';
  end if;
  if to_regprocedure('public.astra_acquire_ai_inference_slot(uuid,integer)') is not null then
    raise exception 'Obsolete inference acquire RPC still exists';
  end if;
  if to_regprocedure('public.astra_renew_ai_inference_slot(uuid,uuid,integer)') is not null then
    raise exception 'Obsolete inference renew RPC still exists';
  end if;
  if to_regprocedure('public.astra_release_ai_inference_slot(uuid,uuid)') is not null then
    raise exception 'Obsolete inference release RPC still exists';
  end if;
  if exists (select 1 from private.astra_ai_request_buckets where bucket_key = 'global-minute') then
    raise exception 'Legacy global request bucket still exists';
  end if;
end
$retirement$;
SQL

echo "Per-account AI request limits, account isolation, and obsolete inference-queue retirement: PASS"
