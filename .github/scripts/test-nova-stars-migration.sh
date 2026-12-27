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
create table if not exists public.astra_user_plans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free','premium'))
);
SQL

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$ROOT/backend/migrations/20261223_nova_public_inference_fair_use.sql"
psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$ROOT/backend/migrations/20261225_nova_account_stars_cooldowns.sql"

psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222'),
 ('33333333-3333-4333-8333-333333333333'),
 ('44444444-4444-4444-8444-444444444444')
on conflict do nothing;
insert into public.astra_user_plans(user_id,plan) values
 ('11111111-1111-4111-8111-111111111111','free'),
 ('22222222-2222-4222-8222-222222222222','premium'),
 ('33333333-3333-4333-8333-333333333333','free'),
 ('44444444-4444-4444-8444-444444444444','free')
on conflict (user_id) do update set plan=excluded.plan;

set role authenticated;
do $stars$
declare
  v_result jsonb;
  v_status jsonb;
  v_free uuid := '11111111-1111-4111-8111-111111111111';
  v_paid uuid := '22222222-2222-4222-8222-222222222222';
  v_refund uuid := '33333333-3333-4333-8333-333333333333';
  v_isolated uuid := '44444444-4444-4444-8444-444444444444';
  v_free_reservation uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_paid_reservation uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  v_refund_reservation uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
begin
  -- Free accounts receive exactly 5,000 Stars and a personal 24-hour cooldown.
  perform set_config('request.jwt.claim.sub', v_free::text, false);
  v_result := public.astra_reserve_nova_credits(v_free_reservation, 5000);
  if v_result->>'allowed' <> 'true' or (v_result->>'dailyLimit')::integer <> 5000 then
    raise exception 'Free account did not receive its 5,000-Star allowance: %', v_result;
  end if;
  v_result := public.astra_reserve_nova_credits('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4', 1);
  if v_result->>'allowed' <> 'false' or v_result->>'cooldownUntil' is null then
    raise exception 'Free account exhaustion did not start cooldown: %', v_result;
  end if;
  if (v_result->>'cooldownUntil')::timestamptz < clock_timestamp() + interval '23 hours'
     or (v_result->>'cooldownUntil')::timestamptz > clock_timestamp() + interval '25 hours' then
    raise exception 'Free cooldown is not 24 hours: %', v_result;
  end if;
  v_status := public.astra_nova_credit_status();
  if v_status->>'isCoolingDown' <> 'true' then
    raise exception 'Free account status did not expose its cooldown: %', v_status;
  end if;

  -- Paid accounts receive exactly 10,000 Stars and a personal 10-hour cooldown.
  perform set_config('request.jwt.claim.sub', v_paid::text, false);
  v_result := public.astra_reserve_nova_credits(v_paid_reservation, 10000);
  if v_result->>'allowed' <> 'true' or (v_result->>'dailyLimit')::integer <> 10000 then
    raise exception 'Paid account did not receive its 10,000-Star allowance: %', v_result;
  end if;
  v_result := public.astra_reserve_nova_credits('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5', 1);
  if v_result->>'allowed' <> 'false' or v_result->>'cooldownUntil' is null then
    raise exception 'Paid account exhaustion did not start cooldown: %', v_result;
  end if;
  if (v_result->>'cooldownUntil')::timestamptz < clock_timestamp() + interval '9 hours'
     or (v_result->>'cooldownUntil')::timestamptz > clock_timestamp() + interval '11 hours' then
    raise exception 'Paid cooldown is not 10 hours: %', v_result;
  end if;

  -- A failed provider call settles zero Stars and does not create a cooldown.
  perform set_config('request.jwt.claim.sub', v_refund::text, false);
  v_result := public.astra_reserve_nova_credits(v_refund_reservation, 100);
  if v_result->>'allowed' <> 'true' then
    raise exception 'Refund test reservation failed: %', v_result;
  end if;
  perform public.astra_settle_nova_credits(v_refund_reservation, 0);
  v_status := public.astra_nova_credit_status();
  if (v_status->>'remainingCredits')::integer <> 5000 or v_status->>'isCoolingDown' <> 'false' then
    raise exception 'Zero-Star failure settlement did not refund allowance: %', v_status;
  end if;

  -- Accounts A/B exhausting their allowance must not block another account.
  perform set_config('request.jwt.claim.sub', v_isolated::text, false);
  v_result := public.astra_reserve_nova_credits('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6', 100);
  if v_result->>'allowed' <> 'true' then
    raise exception 'Another account was affected by a different account cooldown: %', v_result;
  end if;
end
$stars$;
reset role;
SQL

echo "Free/Paid Stars allowances, personal cooldowns, zero-charge refunds and account isolation: PASS"
