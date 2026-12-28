-- Nova per-account Stars allowances with exhaustion-triggered rolling cooldowns.
-- Free: 5,000 Stars, then 24 hours. Paid: 10,000 Stars, then 10 hours.
-- Provider-wide capacity is tracked separately and is not changed by this migration.

create table if not exists private.astra_nova_credit_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan_tier text not null check (plan_tier in ('free','paid')),
  neuron_limit integer not null check (neuron_limit in (5000,10000)),
  used_neurons integer not null default 0 check (used_neurons >= 0),
  reserved_neurons integer not null default 0 check (reserved_neurons >= 0),
  cooldown_started_at timestamptz,
  cooldown_until timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  check ((cooldown_started_at is null) = (cooldown_until is null))
);

alter table private.astra_nova_credit_reservations
  add column if not exists ledger_version integer not null default 1;

alter table private.astra_nova_credit_accounts enable row level security;
revoke all on table private.astra_nova_credit_accounts from public, anon, authenticated, service_role;

-- Carry forward today's usage so applying the migration does not silently refill
-- accounts that have already consumed part of their current daily allowance.
insert into private.astra_nova_credit_accounts (
  user_id, plan_tier, neuron_limit, used_neurons, reserved_neurons, updated_at
)
select distinct on (d.user_id)
  d.user_id, d.plan_tier, d.daily_limit, least(d.used_credits, d.daily_limit),
  least(d.reserved_credits, greatest(0, d.daily_limit - d.used_credits)), clock_timestamp()
from private.astra_nova_credit_daily d
where d.quota_date = (clock_timestamp() at time zone 'UTC')::date
order by d.user_id, d.updated_at desc
on conflict (user_id) do nothing;

-- Existing pending reservations move to the account ledger together with their
-- reserved balance, so they settle against the same quota after migration.
update private.astra_nova_credit_reservations r
   set ledger_version = 2
 where r.status = 'reserved'
   and r.quota_date = (clock_timestamp() at time zone 'UTC')::date
   and exists (select 1 from private.astra_nova_credit_accounts a where a.user_id = r.user_id);

create or replace function public.astra_nova_credit_status()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth
as $$
declare
  v_user uuid := auth.uid();
  v_plan text;
  v_limit integer;
  v_row private.astra_nova_credit_accounts;
  v_now timestamptz := clock_timestamp();
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext(v_user::text), 20481);
  select case when exists (
    select 1 from public.astra_user_plans p where p.user_id = v_user and p.plan = 'premium'
  ) then 'paid' else 'free' end into v_plan;
  v_limit := case when v_plan = 'paid' then 10000 else 5000 end;
  insert into private.astra_nova_credit_accounts(user_id, plan_tier, neuron_limit)
  values (v_user, v_plan, v_limit)
  on conflict (user_id) do nothing;
  select * into v_row from private.astra_nova_credit_accounts
   where user_id = v_user for update;
  if v_row.cooldown_until is not null and v_row.cooldown_until <= v_now then
    update private.astra_nova_credit_accounts
       set plan_tier = v_plan, neuron_limit = v_limit, used_neurons = 0,
           reserved_neurons = 0, cooldown_started_at = null, cooldown_until = null,
           updated_at = v_now
     where user_id = v_user returning * into v_row;
  else
    update private.astra_nova_credit_accounts
       set plan_tier = v_plan, neuron_limit = v_limit, updated_at = v_now
     where user_id = v_user returning * into v_row;
  end if;
  return jsonb_build_object(
    'plan', v_row.plan_tier,
    'starLimit', v_row.neuron_limit,
      'starLimit', v_row.neuron_limit,
    'usedStars', v_row.used_neurons,
    'reservedStars', v_row.reserved_neurons,
    'remainingStars', greatest(0, v_row.neuron_limit - v_row.used_neurons - v_row.reserved_neurons),
    'cooldownActive', v_row.cooldown_until is not null and v_row.cooldown_until > v_now,
    'cooldownStartedAt', v_row.cooldown_started_at,
    'resetAt', v_row.cooldown_until,
    'cooldownHours', case when v_row.plan_tier = 'paid' then 10 else 24 end,
    'unit', 'Nova Stars; estimated token usage divided by 10'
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
  v_plan text;
  v_limit integer;
  v_now timestamptz := clock_timestamp();
  v_reserved integer;
  v_row private.astra_nova_credit_accounts;
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_reservation_id is null or p_credits is null or p_credits not between 1 and 50000 then
    raise exception 'Invalid Nova Stars reservation' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_user::text), 20481);
  delete from private.astra_nova_credit_reservations
   where user_id = v_user and created_at < v_now - interval '30 days';
  if exists (select 1 from private.astra_nova_credit_reservations r where r.reservation_id = p_reservation_id) then
    raise exception 'Reservation identifier already used' using errcode = '23505';
  end if;
  select case when exists (
    select 1 from public.astra_user_plans p where p.user_id = v_user and p.plan = 'premium'
  ) then 'paid' else 'free' end into v_plan;
  v_limit := case when v_plan = 'paid' then 10000 else 5000 end;
  insert into private.astra_nova_credit_accounts(user_id, plan_tier, neuron_limit)
  values (v_user, v_plan, v_limit)
  on conflict (user_id) do nothing;
  select * into v_row from private.astra_nova_credit_accounts
   where user_id = v_user for update;
  if v_row.cooldown_until is not null and v_row.cooldown_until <= v_now then
    update private.astra_nova_credit_accounts
       set plan_tier = v_plan, neuron_limit = v_limit, used_neurons = 0,
           reserved_neurons = 0, cooldown_started_at = null, cooldown_until = null,
           updated_at = v_now
     where user_id = v_user returning * into v_row;
  else
    update private.astra_nova_credit_accounts
       set plan_tier = v_plan, neuron_limit = v_limit, updated_at = v_now
     where user_id = v_user returning * into v_row;
  end if;
  if v_row.cooldown_until is not null and v_row.cooldown_until > v_now then
    return jsonb_build_object(
      'allowed', false, 'plan', v_row.plan_tier, 'starLimit', v_row.neuron_limit,
      'remainingStars', 0, 'cooldownActive', true,
      'cooldownStartedAt', v_row.cooldown_started_at, 'resetAt', v_row.cooldown_until
    );
  end if;
  v_reserved := least(p_credits, greatest(0, v_row.neuron_limit - v_row.used_neurons - v_row.reserved_neurons));
  if v_reserved <= 0 then
    return jsonb_build_object(
      'allowed', false, 'plan', v_row.plan_tier, 'starLimit', v_row.neuron_limit,
      'remainingStars', 0, 'cooldownActive', false,
      'pendingReservations', v_row.reserved_neurons > 0
    );
  end if;
  insert into private.astra_nova_credit_reservations(
    reservation_id, user_id, quota_date, reserved_credits, ledger_version
  ) values (
    p_reservation_id, v_user, (v_now at time zone 'UTC')::date, v_reserved, 2
  );
  update private.astra_nova_credit_accounts
     set reserved_neurons = reserved_neurons + v_reserved, updated_at = v_now
   where user_id = v_user returning * into v_row;
  return jsonb_build_object(
    'allowed', true, 'reservationId', p_reservation_id, 'plan', v_row.plan_tier,
    'starLimit', v_row.neuron_limit,
    'remainingStars', greatest(0, v_row.neuron_limit - v_row.used_neurons - v_row.reserved_neurons),
    'reservedStars', v_reserved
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
  v_row private.astra_nova_credit_accounts;
  v_now timestamptz := clock_timestamp();
  v_cooldown interval;
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_reservation_id is null or p_actual_credits is null or p_actual_credits < 0 then
    raise exception 'Invalid Nova Stars settlement' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_user::text), 20481);
  select * into v_res from private.astra_nova_credit_reservations
   where reservation_id = p_reservation_id and user_id = v_user for update;
  if not found then raise exception 'Nova Stars reservation not found' using errcode = 'P0002'; end if;
  if v_res.status = 'settled' then
    select * into v_row from private.astra_nova_credit_accounts where user_id = v_user;
    return jsonb_build_object('settled', true, 'alreadySettled', true,
      'chargedStars', v_res.settled_credits,
      'remainingStars', greatest(0, v_row.neuron_limit - v_row.used_neurons - v_row.reserved_neurons),
      'remainingStars', greatest(0, v_row.neuron_limit - v_row.used_neurons - v_row.reserved_neurons),
      'resetAt', v_row.cooldown_until);
  end if;
  if v_res.ledger_version = 2 then
    select * into v_row from private.astra_nova_credit_accounts where user_id = v_user for update;
    v_actual := least(p_actual_credits, v_res.reserved_credits);
    update private.astra_nova_credit_accounts
       set reserved_neurons = greatest(0, reserved_neurons - v_res.reserved_credits),
           used_neurons = used_neurons + v_actual,
           updated_at = v_now
     where user_id = v_user returning * into v_row;
    if v_row.cooldown_until is null and v_row.used_neurons >= v_row.neuron_limit then
      v_cooldown := case when v_row.plan_tier = 'paid' then interval '10 hours' else interval '24 hours' end;
      update private.astra_nova_credit_accounts
         set cooldown_started_at = v_now, cooldown_until = v_now + v_cooldown,
             updated_at = v_now
       where user_id = v_user returning * into v_row;
    end if;
  else
    -- A pre-migration in-flight reservation is settled against the legacy daily ledger.
    update private.astra_nova_credit_daily
       set reserved_credits = greatest(0, reserved_credits - v_res.reserved_credits),
           used_credits = used_credits + least(p_actual_credits, v_res.reserved_credits),
           updated_at = v_now
     where user_id = v_user and quota_date = v_res.quota_date;
    select * into v_row from private.astra_nova_credit_accounts where user_id = v_user;
  end if;
  update private.astra_nova_credit_reservations
     set status = 'settled', settled_credits = case when v_res.ledger_version = 2 then v_actual else least(p_actual_credits, v_res.reserved_credits) end,
         settled_at = v_now
   where reservation_id = p_reservation_id and user_id = v_user;
  return jsonb_build_object(
    'settled', true, 'alreadySettled', false,
    'chargedStars', case when v_res.ledger_version = 2 then v_actual else least(p_actual_credits, v_res.reserved_credits) end,
    'remainingStars', case when v_res.ledger_version = 2
      then greatest(0, v_row.neuron_limit - v_row.used_neurons - v_row.reserved_neurons)
      else null end,
    'resetAt', v_row.cooldown_until
  );
end;
$$;

revoke all on function public.astra_nova_credit_status() from public, anon;
revoke all on function public.astra_reserve_nova_credits(uuid,integer) from public, anon;
revoke all on function public.astra_settle_nova_credits(uuid,integer) from public, anon;
grant execute on function public.astra_nova_credit_status() to authenticated;
grant execute on function public.astra_reserve_nova_credits(uuid,integer) to authenticated;
grant execute on function public.astra_settle_nova_credits(uuid,integer) to authenticated;

comment on table private.astra_nova_credit_accounts is
  'Per-account Nova Stars ledger. Free: 5,000 then 24-hour cooldown. Paid: 10,000 then 10-hour cooldown. Cooldown begins at the settlement that exhausts the account quota.';
