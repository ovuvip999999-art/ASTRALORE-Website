-- Enforce isolated, account-owned Stars cooldowns after an account exhausts its allowance.
-- Free accounts cool down for 24 hours; Paid accounts cool down for 10 hours.
alter table private.astra_nova_credit_daily
  add column if not exists cooldown_until timestamptz;

create or replace function public.astra_nova_credit_status()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now at time zone 'UTC')::date;
  v_plan text;
  v_limit integer;
  v_row private.astra_nova_credit_daily;
  v_cooldown timestamptz;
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
  if v_row.cooldown_until is not null and v_row.cooldown_until <= v_now then
    update private.astra_nova_credit_daily
       set used_credits = 0, cooldown_until = null, updated_at = v_now
     where user_id = v_user and quota_date = v_today
     returning * into v_row;
  end if;
  select max(d.cooldown_until) into v_cooldown
    from private.astra_nova_credit_daily d
   where d.user_id = v_user and d.cooldown_until > v_now;
  return jsonb_build_object(
    'plan', v_row.plan_tier,
    'dailyLimit', v_row.daily_limit,
    'usedCredits', v_row.used_credits,
    'reservedCredits', v_row.reserved_credits,
    'remainingCredits', greatest(0, v_row.daily_limit - v_row.used_credits - v_row.reserved_credits),
    'quotaDate', v_row.quota_date,
    'cooldownUntil', v_cooldown,
    'isCoolingDown', v_cooldown is not null,
    'resetsAt', coalesce(v_cooldown, ((v_today + 1)::timestamp at time zone 'UTC')),
    'unit', 'Stars; estimated token usage divided by 10'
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
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now at time zone 'UTC')::date;
  v_plan text;
  v_limit integer;
  v_row private.astra_nova_credit_daily;
  v_cooldown timestamptz;
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_reservation_id is null or p_credits is null or p_credits not between 1 and 50000 then
    raise exception 'Invalid Nova Stars reservation' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_user::text), 20481);
  delete from private.astra_nova_credit_reservations
   where user_id = v_user and created_at < v_now - interval '30 days';
  delete from private.astra_nova_credit_daily
   where user_id = v_user and quota_date < v_today - 90;
  if exists (select 1 from private.astra_nova_credit_reservations r where r.reservation_id = p_reservation_id) then
    raise exception 'Reservation identifier already used' using errcode = '23505';
  end if;
  select max(d.cooldown_until) into v_cooldown
    from private.astra_nova_credit_daily d
   where d.user_id = v_user and d.cooldown_until > v_now;
  if v_cooldown is not null then
    select case when exists (
      select 1 from public.astra_user_plans p where p.user_id = v_user and p.plan = 'premium'
    ) then 'paid' else 'free' end into v_plan;
    v_limit := case when v_plan = 'paid' then 10000 else 5000 end;
    return jsonb_build_object(
      'allowed', false, 'plan', v_plan, 'dailyLimit', v_limit,
      'remainingCredits', 0, 'cooldownUntil', v_cooldown, 'resetsAt', v_cooldown
    );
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
  if v_row.cooldown_until is not null and v_row.cooldown_until <= v_now then
    update private.astra_nova_credit_daily
       set used_credits = 0, cooldown_until = null, updated_at = v_now
     where user_id = v_user and quota_date = v_today
     returning * into v_row;
  end if;
  if v_row.used_credits + v_row.reserved_credits + p_credits > v_row.daily_limit then
    v_cooldown := v_now + case when v_plan = 'paid' then interval '10 hours' else interval '24 hours' end;
    update private.astra_nova_credit_daily
       set cooldown_until = v_cooldown, updated_at = v_now
     where user_id = v_user and quota_date = v_today
     returning * into v_row;
    return jsonb_build_object(
      'allowed', false, 'plan', v_row.plan_tier, 'dailyLimit', v_row.daily_limit,
      'remainingCredits', greatest(0, v_row.daily_limit - v_row.used_credits - v_row.reserved_credits),
      'cooldownUntil', v_cooldown, 'resetsAt', v_cooldown
    );
  end if;
  insert into private.astra_nova_credit_reservations(
    reservation_id, user_id, quota_date, reserved_credits
  ) values (p_reservation_id, v_user, v_today, p_credits);
  update private.astra_nova_credit_daily
     set reserved_credits = reserved_credits + p_credits, updated_at = v_now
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

comment on column private.astra_nova_credit_daily.cooldown_until is
  'Account-specific Stars cooldown. Free: 24 hours; Paid: 10 hours. Never shared across users.';
