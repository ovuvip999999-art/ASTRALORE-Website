#!/usr/bin/env bash
set -euo pipefail

: "${ASTRA_TEST_DATABASE_URL:?ASTRA_TEST_DATABASE_URL is required}"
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

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$ROOT/backend/migrations/20261213_astra_ai_public_capacity.sql"

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
delete from private.astra_ai_request_buckets where bucket_key = 'global-minute';
set role authenticated;
do $account$
declare
  v_result jsonb;
  v_user uuid := '11111111-1111-4111-8111-111111111111';
  i integer;
begin
  perform set_config('request.jwt.claim.sub', v_user::text, false);
  for i in 1..20 loop
    v_result := public.astra_consume_ai_request_capacity();
    if v_result->>'allowed' <> 'true' then
      raise exception 'Request % unexpectedly denied: %', i, v_result;
    end if;
  end loop;
  v_result := public.astra_consume_ai_request_capacity();
  if v_result->>'allowed' <> 'false' or v_result->>'scope' <> 'account' then
    raise exception 'Account minute limit did not reject request 21: %', v_result;
  end if;
end
$account$;
reset role;
delete from private.astra_ai_request_buckets where bucket_key = 'global-minute';
set role authenticated;
do $global$
declare
  v_result jsonb;
  v_user uuid;
  i integer;
  account_no integer;
begin
  for account_no in 1..15 loop
    v_user := ('22222222-2222-4222-8222-' || lpad(account_no::text, 12, '0'))::uuid;
    perform set_config('request.jwt.claim.sub', v_user::text, false);
    for i in 1..20 loop
      v_result := public.astra_consume_ai_request_capacity();
      if v_result->>'allowed' <> 'true' then
        raise exception 'Global request % unexpectedly denied: %', ((account_no - 1) * 20 + i), v_result;
      end if;
    end loop;
  end loop;
  perform set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', false);
  v_result := public.astra_consume_ai_request_capacity();
  if v_result->>'allowed' <> 'false' or v_result->>'scope' <> 'global' then
    raise exception 'Global minute limit did not reject request 301: %', v_result;
  end if;
end
$global$;
reset role;
SQL

echo "ASTRA AI capacity migration and atomic quota tests: PASS"

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$ROOT/backend/migrations/20261213_astra_ai_inference_queue.sql"
psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$ROOT/backend/migrations/20261213_astra_ai_inference_queue_stale_cleanup.sql"

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222'),
 ('33333333-3333-4333-8333-333333333333'),
 ('44444444-4444-4444-8444-444444444444'),
 ('55555555-5555-4555-8555-555555555555'),
 ('66666666-6666-4666-8666-666666666666')
on conflict do nothing;

set role authenticated;
do $queue$
declare
  v_ids uuid[] := array[
    '11111111-1111-4111-8111-111111111111'::uuid,
    '22222222-2222-4222-8222-222222222222'::uuid,
    '33333333-3333-4333-8333-333333333333'::uuid,
    '44444444-4444-4444-8444-444444444444'::uuid
  ];
  v_requests uuid[] := array[
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'::uuid,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'::uuid,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'::uuid,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'::uuid
  ];
  v_result jsonb;
  v_token uuid;
  v_waiting uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  i integer;
begin
  for i in 1..4 loop
    perform set_config('request.jwt.claim.sub', v_ids[i]::text, false);
    v_result := public.astra_acquire_ai_inference_slot(v_requests[i], 180);
    if v_result->>'granted' <> 'true' then
      raise exception 'Slot % was not granted: %', i, v_result;
    end if;
  end loop;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', false);
  v_result := public.astra_acquire_ai_inference_slot(v_waiting, 180);
  if v_result->>'granted' <> 'false' or (v_result->>'queue_position')::integer <> 1 then
    raise exception 'Fifth request did not wait at FIFO position 1: %', v_result;
  end if;

  -- A different account cannot release a lease owned by another account.
  perform set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', false);
  if public.astra_release_ai_inference_slot(v_requests[1], null) then
    raise exception 'Cross-account lease release unexpectedly succeeded';
  end if;

  perform set_config('request.jwt.claim.sub', v_ids[1]::text, false);
  v_result := public.astra_acquire_ai_inference_slot(v_requests[1], 180);
  v_token := (v_result->>'lease_token')::uuid;
  if not public.astra_release_ai_inference_slot(v_requests[1], v_token) then
    raise exception 'Owner could not release own lease';
  end if;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', false);
  v_result := public.astra_acquire_ai_inference_slot(v_waiting, 180);
  if v_result->>'granted' <> 'true' then
    raise exception 'FIFO waiter was not granted the released slot: %', v_result;
  end if;
  v_token := (v_result->>'lease_token')::uuid;
  if not public.astra_renew_ai_inference_slot(v_waiting, v_token, 180) then
    raise exception 'Active lease renewal failed';
  end if;
  if not public.astra_release_ai_inference_slot(v_waiting, v_token) then
    raise exception 'Active lease release failed';
  end if;
end
$queue$;
reset role;

-- Expired leases are recovered to the queue and can be claimed again.
update private.astra_ai_inference_queue
set lease_expires_at = clock_timestamp() - interval '1 second'
where request_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
set role authenticated;
do $expiry$
declare v_result jsonb;
begin
  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
  v_result := public.astra_acquire_ai_inference_slot('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 180);
  if v_result->>'granted' <> 'true' then
    raise exception 'Expired lease was not recovered: %', v_result;
  end if;
end
$expiry$;
reset role;
SQL


insert into private.astra_ai_inference_queue(request_id,user_id,status,created_at)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','66666666-6666-4666-8666-666666666666','queued',clock_timestamp()-interval '3 minutes')
on conflict (request_id) do update set status='queued',created_at=excluded.created_at,completed_at=null,lease_token=null,lease_expires_at=null;
set role authenticated;
do $stale$
declare v_result jsonb;
begin
  perform set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',false);
  v_result:=public.astra_acquire_ai_inference_slot('dddddddd-dddd-4ddd-8ddd-dddddddddddd',180);
  if v_result->>'granted'<>'true' then raise exception 'New queue request was not admitted after stale cleanup: %',v_result; end if;
end
$stale$;
reset role;
do $verify_stale$
begin
  if not exists(select 1 from private.astra_ai_inference_queue where request_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc' and status='completed') then
    raise exception 'Abandoned waiting request was not expired';
  end if;
end
$verify_stale$;

echo "ASTRA AI FIFO queue, concurrency slots, owner isolation, lease renewal/release and expiry recovery: PASS"
