-- Nova Public Inference & Fair-Use Engine.
-- Application credits are a provider-neutral usage budget, not provider neurons.
-- Free: 5,000 credits/day. Paid (existing premium entitlement): 10,000 credits/day.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.astra_nova_credit_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  quota_date date not null,
  plan_tier text not null check (plan_tier in ('free','paid')),
  daily_limit integer not null check (daily_limit in (5000,10000)),
  used_credits integer not null default 0 check (used_credits >= 0),
  reserved_credits integer not null default 0 check (reserved_credits >= 0),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, quota_date),
  check (used_credits + reserved_credits >= 0)
);
create table if not exists private.astra_nova_credit_reservations (
  reservation_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  quota_date date not null,
  reserved_credits integer not null check (reserved_credits > 0),
  settled_credits integer,
  status text not null default 'reserved' check (status in ('reserved','settled')),
  created_at timestamptz not null default clock_timestamp(),
  settled_at timestamptz
);
create index if not exists astra_nova_credit_reservations_user_day_idx
  on private.astra_nova_credit_reservations(user_id, quota_date, status);
create index if not exists astra_nova_credit_reservations_created_idx
  on private.astra_nova_credit_reservations(created_at);
alter table private.astra_nova_credit_daily enable row level security;
alter table private.astra_nova_credit_reservations enable row level security;
revoke all on table private.astra_nova_credit_daily from public, anon, authenticated, service_role;
revoke all on table private.astra_nova_credit_reservations from public, anon, authenticated, service_role;

create or replace function public.astra_nova_credit_status()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (clock_timestamp() at time zone 'UTC')::date;
  v_plan text;
  v_limit integer;
  v_row private.astra_nova_credit_daily;
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select case when exists (
    select 1 from public.astra_user_plans p where p.user_id = v_user and p.plan = 'premium'
  ) then 'paid' else 'free' end into v_plan;
  v_limit := case when v_plan = 'paid' then 10000 else 5000 end;
  insert into private.astra_nova_credit_daily(user_id, quota_date, plan_tier, daily_limit)
  values (v_user, v_today, v_plan, v_limit)
  on conflict (user_id, quota_date) do update
    set plan_tier = excluded.plan_tier, daily_limit = excluded.daily_limit,
        updated_at = clock_timestamp()
  returning * into v_row;
  return jsonb_build_object(
    'plan', v_row.plan_tier,
    'dailyLimit', v_row.daily_limit,
    'usedCredits', v_row.used_credits,
    'reservedCredits', v_row.reserved_credits,
    'remainingCredits', greatest(0, v_row.daily_limit - v_row.used_credits - v_row.reserved_credits),
    'quotaDate', v_row.quota_date,
    'resetsAt', ((v_today + 1)::timestamp at time zone 'UTC'),
    'unit', 'Nova Credits; estimated token usage divided by 10'
  );
end;
$$;

create or replace function public.astra_reserve_nova_credits(
  p_reservation_id uuid,
  p_credits integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (clock_timestamp() at time zone 'UTC')::date;
  v_plan text;
  v_limit integer;
  v_row private.astra_nova_credit_daily;
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_reservation_id is null or p_credits is null or p_credits not between 1 and 50000 then
    raise exception 'Invalid Nova credit reservation' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_user::text), 20481);
  delete from private.astra_nova_credit_reservations
   where user_id = v_user and created_at < clock_timestamp() - interval '30 days';
  delete from private.astra_nova_credit_daily
   where user_id = v_user and quota_date < v_today - 90;
  if exists (select 1 from private.astra_nova_credit_reservations r where r.reservation_id = p_reservation_id) then
    raise exception 'Reservation identifier already used' using errcode = '23505';
  end if;
  select case when exists (
    select 1 from public.astra_user_plans p where p.user_id = v_user and p.plan = 'premium'
  ) then 'paid' else 'free' end into v_plan;
  v_limit := case when v_plan = 'paid' then 10000 else 5000 end;
  insert into private.astra_nova_credit_daily(user_id, quota_date, plan_tier, daily_limit)
  values (v_user, v_today, v_plan, v_limit)
  on conflict (user_id, quota_date) do update
    set plan_tier = excluded.plan_tier, daily_limit = excluded.daily_limit,
        updated_at = clock_timestamp()
  returning * into v_row;
  if v_row.used_credits + v_row.reserved_credits + p_credits > v_row.daily_limit then
    return jsonb_build_object(
      'allowed', false, 'plan', v_row.plan_tier, 'dailyLimit', v_row.daily_limit,
      'remainingCredits', greatest(0, v_row.daily_limit - v_row.used_credits - v_row.reserved_credits),
      'resetsAt', ((v_today + 1)::timestamp at time zone 'UTC')
    );
  end if;
  insert into private.astra_nova_credit_reservations(
    reservation_id, user_id, quota_date, reserved_credits
  ) values (p_reservation_id, v_user, v_today, p_credits);
  update private.astra_nova_credit_daily
     set reserved_credits = reserved_credits + p_credits, updated_at = clock_timestamp()
   where user_id = v_user and quota_date = v_today
   returning * into v_row;
  return jsonb_build_object(
    'allowed', true, 'reservationId', p_reservation_id, 'plan', v_row.plan_tier,
    'dailyLimit', v_row.daily_limit,
    'remainingCredits', greatest(0, v_row.daily_limit - v_row.used_credits - v_row.reserved_credits),
    'reservedCredits', p_credits
  );
end;
$$;

create or replace function public.astra_settle_nova_credits(
  p_reservation_id uuid,
  p_actual_credits integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, private, auth
as $$
declare
  v_user uuid := auth.uid();
  v_res private.astra_nova_credit_reservations;
  v_actual integer;
  v_row private.astra_nova_credit_daily;
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_reservation_id is null or p_actual_credits is null or p_actual_credits < 0 then
    raise exception 'Invalid Nova credit settlement' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_user::text), 20481);
  select * into v_res from private.astra_nova_credit_reservations
   where reservation_id = p_reservation_id and user_id = v_user for update;
  if not found then raise exception 'Nova credit reservation not found' using errcode = 'P0002'; end if;
  if v_res.status = 'settled' then
    select * into v_row from private.astra_nova_credit_daily
     where user_id = v_user and quota_date = v_res.quota_date;
    return jsonb_build_object('settled', true, 'alreadySettled', true,
      'chargedCredits', v_res.settled_credits,
      'remainingCredits', greatest(0, v_row.daily_limit - v_row.used_credits - v_row.reserved_credits));
  end if;
  v_actual := least(p_actual_credits, v_res.reserved_credits);
  update private.astra_nova_credit_daily
     set reserved_credits = greatest(0, reserved_credits - v_res.reserved_credits),
         used_credits = used_credits + v_actual,
         updated_at = clock_timestamp()
   where user_id = v_user and quota_date = v_res.quota_date
   returning * into v_row;
  update private.astra_nova_credit_reservations
     set status = 'settled', settled_credits = v_actual, settled_at = clock_timestamp()
   where reservation_id = p_reservation_id and user_id = v_user;
  return jsonb_build_object('settled', true, 'alreadySettled', false,
    'chargedCredits', v_actual,
    'remainingCredits', greatest(0, v_row.daily_limit - v_row.used_credits - v_row.reserved_credits));
end;
$$;

revoke all on function public.astra_nova_credit_status() from public, anon;
revoke all on function public.astra_reserve_nova_credits(uuid,integer) from public, anon;
revoke all on function public.astra_settle_nova_credits(uuid,integer) from public, anon;
grant execute on function public.astra_nova_credit_status() to authenticated;
grant execute on function public.astra_reserve_nova_credits(uuid,integer) to authenticated;
grant execute on function public.astra_settle_nova_credits(uuid,integer) to authenticated;

comment on schema private is 'Private application state; do not expose directly to browser clients.';
comment on table private.astra_nova_credit_daily is
  'Per-user UTC-day Nova Credit ledger. Free accounts receive 5,000; premium/paid accounts receive 10,000 application credits.';
comment on table private.astra_nova_credit_reservations is
  'Idempotent inference reservations settled against estimated token usage; old-day balances do not carry forward and stale reservation records are pruned after 30 days.';
