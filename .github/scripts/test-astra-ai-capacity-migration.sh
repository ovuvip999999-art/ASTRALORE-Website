#!/usr/bin/env bash
set -euo pipefail

: "\${ASTRA_TEST_DATABASE_URL:?ASTRA_TEST_DATABASE_URL is required}"
ROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")/../.." && pwd)"

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
do $setup$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end
$setup$;
create schema if not exists auth;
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
