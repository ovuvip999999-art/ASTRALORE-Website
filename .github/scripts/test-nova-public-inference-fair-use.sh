#!/usr/bin/env bash
set -euo pipefail

: "${ASTRA_TEST_DATABASE_URL:?ASTRA_TEST_DATABASE_URL is required}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end
$roles$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key);
create or replace function auth.uid()
returns uuid language sql stable
as $fn$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $fn$;
create table if not exists public.astra_user_plans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free','premium')),
  updated_at timestamptz not null default now()
);
insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222')
on conflict do nothing;
insert into public.astra_user_plans(user_id, plan) values
 ('22222222-2222-4222-8222-222222222222', 'premium')
on conflict (user_id) do update set plan = excluded.plan;
SQL

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$ROOT/backend/migrations/20261223_nova_public_inference_fair_use.sql"

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
set role authenticated;
do $fair_use$
declare
  v_user uuid := '11111111-1111-4111-8111-111111111111';
  v_other uuid := '22222222-2222-4222-8222-222222222222';
  v_reservation uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_paid_reservation uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  v_status jsonb;
  v_result jsonb;
begin
  perform set_config('request.jwt.claim.sub', v_user::text, false);
  v_status := public.astra_nova_credit_status();
  if v_status->>'plan' <> 'free' or (v_status->>'dailyLimit')::integer <> 5000 then
    raise exception 'Free plan allowance must be 5,000: %', v_status;
  end if;

  v_result := public.astra_reserve_nova_credits(v_reservation, 4800);
  if v_result->>'allowed' <> 'true' then raise exception 'Free user could not reserve within allowance: %', v_result; end if;
  v_result := public.astra_reserve_nova_credits('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 300);
  if v_result->>'allowed' <> 'false' then raise exception 'Free user exceeded daily allowance: %', v_result; end if;

  v_result := public.astra_settle_nova_credits(v_reservation, 3000);
  if v_result->>'settled' <> 'true' or (v_result->>'chargedCredits')::integer <> 3000 then
    raise exception 'Free reservation settlement failed: %', v_result;
  end if;
  v_result := public.astra_settle_nova_credits(v_reservation, 3000);
  if v_result->>'alreadySettled' <> 'true' then raise exception 'Settlement must be idempotent: %', v_result; end if;

  perform set_config('request.jwt.claim.sub', v_other::text, false);
  begin
    perform public.astra_settle_nova_credits(v_reservation, 0);
    raise exception 'Cross-account reservation settlement unexpectedly succeeded';
  exception when sqlstate 'P0002' then
    null;
  end;

  -- Premium is the existing paid entitlement source for a separate account.
  perform set_config('request.jwt.claim.sub', v_other::text, false);
  v_status := public.astra_nova_credit_status();
  if v_status->>'plan' <> 'paid' or (v_status->>'dailyLimit')::integer <> 10000 then
    raise exception 'Paid plan allowance must be 10,000: %', v_status;
  end if;
  v_result := public.astra_reserve_nova_credits(v_paid_reservation, 6000);
  if v_result->>'allowed' <> 'true' then raise exception 'Paid user could not reserve within allowance: %', v_result; end if;
  v_result := public.astra_settle_nova_credits(v_paid_reservation, 6000);
  if (v_result->>'remainingCredits')::integer <> 4000 then
    raise exception 'Paid balance should retain 4,000 credits: %', v_result;
  end if;
end
$fair_use$;
reset role;
SQL

echo "Nova Public Inference fair-use migration, Free/Paid quotas, atomic reservation, settlement, idempotency and owner isolation: PASS"
