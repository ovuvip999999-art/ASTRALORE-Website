-- Durable NADI authorization store and server-only Stars ledger bridge.
-- Depends on Nova Stars ledger migrations:
--   20261223_nova_public_inference_fair_use.sql
--   20261225_nova_per_account_neuron_cooldowns.sql
-- Apply only after those migrations in an isolated development database.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.astra_nadi_account_refs (
  account_ref text primary key check (account_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);

create table if not exists private.astra_nadi_dispatch_authorizations (
  permit_id uuid primary key,
  receipt_id text not null,
  account_ref text not null references private.astra_nadi_account_refs(account_ref) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  reservation_id uuid not null unique,
  request_id text not null unique,
  model_id text not null,
  model_revision text not null check (model_revision ~ '^sha256:[a-f0-9]{64}$'),
  payload_sha256 text not null check (payload_sha256 ~ '^[a-f0-9]{64}$'),
  reserved_stars integer not null check (reserved_stars between 1 and 50000),
  expires_at timestamptz not null,
  status text not null check (status in ('authorized','consumed','settling','settled','revoked')),
  settlement_stars integer check (settlement_stars between 0 and 50000),
  settlement_result jsonb,
  created_at timestamptz not null default clock_timestamp(),
  consumed_at timestamptz,
  settled_at timestamptz
);
create index if not exists astra_nadi_authorizations_user_created_idx
  on private.astra_nadi_dispatch_authorizations(user_id, created_at desc);
alter table private.astra_nadi_account_refs enable row level security;
alter table private.astra_nadi_dispatch_authorizations enable row level security;
revoke all on table private.astra_nadi_account_refs from public, anon, authenticated, service_role;
revoke all on table private.astra_nadi_dispatch_authorizations from public, anon, authenticated, service_role;
grant usage on schema private to service_role;
grant select, insert on table private.astra_nadi_account_refs to service_role;
grant select, insert, update on table private.astra_nadi_dispatch_authorizations to service_role;
grant select, insert, update on table private.astra_nova_credit_accounts to service_role;
grant select, insert, update on table private.astra_nova_credit_reservations to service_role;
grant select on table public.astra_user_plans to service_role;

-- Bind opaque consent account references to an authenticated ASTRA account.
-- This is callable only by the trusted backend using its service-role credential.
create or replace function public.astra_nadi_bind_account_ref(p_account_ref text, p_user_id uuid)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, private, auth
as $$
declare v_existing uuid;
begin
  if p_account_ref is null or p_account_ref !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$' or p_user_id is null then
    raise exception 'Invalid NADI account reference' using errcode = '22023';
  end if;
  select user_id into v_existing from private.astra_nadi_account_refs where account_ref = p_account_ref;
  if found then
    if v_existing <> p_user_id then raise exception 'NADI account reference already bound' using errcode = '23505'; end if;
    return jsonb_build_object('bound', true, 'alreadyBound', true);
  end if;
  insert into private.astra_nadi_account_refs(account_ref,user_id) values (p_account_ref,p_user_id);
  return jsonb_build_object('bound', true, 'alreadyBound', false);
end;
$$;

-- Return one stable opaque account reference per authenticated ASTRA account.
-- The trusted Worker supplies the authenticated user id and a fresh random candidate.
create or replace function public.astra_nadi_get_or_create_account_ref(
  p_user_id uuid,p_candidate_ref text
) returns text language plpgsql security invoker set search_path = pg_catalog, private, auth
as $$
declare v_account_ref text;
begin
  if p_user_id is null or p_candidate_ref is null or
    p_candidate_ref !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$' then
    raise exception 'Invalid NADI account reference request' using errcode='22023';
  end if;
  insert into private.astra_nadi_account_refs(account_ref,user_id)
    values(p_candidate_ref,p_user_id)
  on conflict(user_id) do nothing;
  select account_ref into v_account_ref
    from private.astra_nadi_account_refs where user_id=p_user_id;
  if v_account_ref is null then
    raise exception 'NADI account reference could not be created' using errcode='55000';
  end if;
  return v_account_ref;
end;
$$;

-- Identity is resolved from the opaque account reference, never supplied as user_id.
create or replace function public.astra_nadi_reserve_stars(
  p_account_ref text, p_reservation_id uuid, p_stars integer
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, private, auth
as $$
declare
  v_user uuid; v_plan text; v_limit integer; v_now timestamptz := clock_timestamp();
  v_row private.astra_nova_credit_accounts; v_available integer;
begin
  select user_id into v_user from private.astra_nadi_account_refs where account_ref = p_account_ref;
  if v_user is null then raise exception 'NADI account reference not found' using errcode = 'P0002'; end if;
  if p_reservation_id is null or p_stars is null or p_stars not between 1 and 50000 then
    raise exception 'Invalid NADI Stars reservation' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_user::text), 20481);
  if exists (select 1 from private.astra_nova_credit_reservations where reservation_id = p_reservation_id) then
    raise exception 'NADI Stars reservation identifier already used' using errcode = '23505';
  end if;
  select case when exists (
    select 1 from public.astra_user_plans p where p.user_id = v_user and p.plan = 'premium'
  ) then 'paid' else 'free' end into v_plan;
  v_limit := case when v_plan = 'paid' then 10000 else 5000 end;
  insert into private.astra_nova_credit_accounts(user_id,plan_tier,neuron_limit)
  values (v_user,v_plan,v_limit) on conflict (user_id) do nothing;
  select * into v_row from private.astra_nova_credit_accounts where user_id = v_user for update;
  if v_row.cooldown_until is not null and v_row.cooldown_until <= v_now then
    update private.astra_nova_credit_accounts set plan_tier=v_plan, neuron_limit=v_limit,
      used_neurons=0,reserved_neurons=0,cooldown_started_at=null,cooldown_until=null,updated_at=v_now
      where user_id=v_user returning * into v_row;
  else
    update private.astra_nova_credit_accounts set plan_tier=v_plan,neuron_limit=v_limit,updated_at=v_now
      where user_id=v_user returning * into v_row;
  end if;
  if v_row.cooldown_until is not null and v_row.cooldown_until > v_now then
    return jsonb_build_object('allowed',false,'reservedStars',0,'cooldownActive',true,'resetAt',v_row.cooldown_until);
  end if;
  v_available := greatest(0,v_row.neuron_limit-v_row.used_neurons-v_row.reserved_neurons);
  if v_available < p_stars then
    return jsonb_build_object('allowed',false,'reservedStars',0,'cooldownActive',false,'remainingStars',v_available);
  end if;
  insert into private.astra_nova_credit_reservations(
    reservation_id,user_id,quota_date,reserved_credits,ledger_version
  ) values (p_reservation_id,v_user,(v_now at time zone 'UTC')::date,p_stars,2);
  update private.astra_nova_credit_accounts set reserved_neurons=reserved_neurons+p_stars,updated_at=v_now
    where user_id=v_user returning * into v_row;
  return jsonb_build_object('allowed',true,'reservedStars',p_stars,'plan',v_row.plan_tier,
    'remainingStars',greatest(0,v_row.neuron_limit-v_row.used_neurons-v_row.reserved_neurons),
    'cooldownActive',false);
end;
$$;

-- Idempotent settlement/refund. The caller supplies account_ref + reservation UUID;
-- the user identity is resolved server-side and cross-account reservations are rejected.
create or replace function public.astra_nadi_settle_stars(
  p_account_ref text, p_reservation_id uuid, p_actual_stars integer
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, private, auth
as $$
declare
  v_user uuid; v_res private.astra_nova_credit_reservations;
  v_account private.astra_nova_credit_accounts; v_actual integer;
  v_now timestamptz := clock_timestamp(); v_cooldown interval;
begin
  select user_id into v_user from private.astra_nadi_account_refs where account_ref=p_account_ref;
  if v_user is null then raise exception 'NADI account reference not found' using errcode='P0002'; end if;
  if p_reservation_id is null or p_actual_stars is null or p_actual_stars < 0 then
    raise exception 'Invalid NADI Stars settlement' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_user::text),20481);
  select * into v_res from private.astra_nova_credit_reservations
    where reservation_id=p_reservation_id and user_id=v_user for update;
  if not found then raise exception 'NADI Stars reservation not found' using errcode='P0002'; end if;
  if v_res.status='settled' then
    select * into v_account from private.astra_nova_credit_accounts where user_id=v_user;
    return jsonb_build_object('settled',true,'alreadySettled',true,
      'chargedStars',v_res.settled_credits,
      'remainingStars',greatest(0,v_account.neuron_limit-v_account.used_neurons-v_account.reserved_neurons),
      'resetAt',v_account.cooldown_until);
  end if;
  if v_res.ledger_version <> 2 then raise exception 'Unsupported NADI Stars ledger version' using errcode='55000'; end if;
  select * into v_account from private.astra_nova_credit_accounts where user_id=v_user for update;
  if not found then raise exception 'NADI Stars account missing' using errcode='P0002'; end if;
  v_actual := least(p_actual_stars,v_res.reserved_credits);
  update private.astra_nova_credit_accounts set
    reserved_neurons=greatest(0,reserved_neurons-v_res.reserved_credits),
    used_neurons=used_neurons+v_actual,updated_at=v_now
    where user_id=v_user returning * into v_account;
  if v_account.cooldown_until is null and v_account.used_neurons >= v_account.neuron_limit then
    v_cooldown := case when v_account.plan_tier='paid' then interval '10 hours' else interval '24 hours' end;
    update private.astra_nova_credit_accounts set cooldown_started_at=v_now,
      cooldown_until=v_now+v_cooldown,updated_at=v_now where user_id=v_user returning * into v_account;
  end if;
  update private.astra_nova_credit_reservations set status='settled',settled_credits=v_actual,settled_at=v_now
    where reservation_id=p_reservation_id and user_id=v_user;
  return jsonb_build_object('settled',true,'alreadySettled',false,'chargedStars',v_actual,
    'remainingStars',greatest(0,v_account.neuron_limit-v_account.used_neurons-v_account.reserved_neurons),
    'resetAt',v_account.cooldown_until);
end;
$$;

create or replace function public.astra_nadi_authorization_create(p_record jsonb)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, private, auth
as $$
declare v_user uuid; v_row private.astra_nadi_dispatch_authorizations;
begin
  if jsonb_typeof(p_record)<>'object' then raise exception 'Invalid NADI authorization record' using errcode='22023'; end if;
  select user_id into v_user from private.astra_nadi_account_refs where account_ref=p_record->>'accountRef';
  if v_user is null then raise exception 'NADI account reference not found' using errcode='P0002'; end if;
  if not exists (
    select 1 from private.astra_nova_credit_reservations r
    where r.reservation_id=(p_record->>'reservationId')::uuid
      and r.user_id=v_user and r.reserved_credits=(p_record->>'reservedStars')::integer
      and r.status='reserved' and r.ledger_version=2
  ) then raise exception 'NADI Stars reservation binding invalid' using errcode='23503'; end if;
  insert into private.astra_nadi_dispatch_authorizations(
    permit_id,receipt_id,account_ref,user_id,reservation_id,request_id,model_id,model_revision,
    payload_sha256,reserved_stars,expires_at,status
  ) values (
    (p_record->>'permitId')::uuid,p_record->>'receiptId',p_record->>'accountRef',v_user,
    (p_record->>'reservationId')::uuid,p_record->>'requestId',p_record->>'modelId',
    p_record->>'modelRevision',p_record->>'payloadSha256',(p_record->>'reservedStars')::integer,
    to_timestamp((p_record->>'expiresAt')::double precision/1000.0),p_record->>'status'
  ) returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.astra_nadi_authorization_get(p_permit_id uuid)
returns jsonb language sql security invoker set search_path = pg_catalog, private
as $$ select to_jsonb(a) from private.astra_nadi_dispatch_authorizations a where a.permit_id=p_permit_id $$;

create or replace function public.astra_nadi_authorization_get_by_request_id(p_request_id text)
returns jsonb language sql security invoker set search_path = pg_catalog, private
as $$ select to_jsonb(a) from private.astra_nadi_dispatch_authorizations a where a.request_id=p_request_id $$;

create or replace function public.astra_nadi_authorization_consume(p_permit_id uuid,p_binding jsonb,p_now_ms bigint)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, private
as $$
declare v_row private.astra_nadi_dispatch_authorizations;
begin
  update private.astra_nadi_dispatch_authorizations a set status='consumed',consumed_at=clock_timestamp()
  where a.permit_id=p_permit_id and a.status='authorized'
    and a.expires_at > to_timestamp(p_now_ms::double precision/1000.0)
    and a.request_id=p_binding->>'requestId' and a.model_id=p_binding->>'modelId'
    and a.model_revision=p_binding->>'modelRevision' and a.payload_sha256=p_binding->>'payloadSha256'
  returning * into v_row;
  if not found then return null; end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.astra_nadi_authorization_revoke(p_permit_id uuid,p_now_ms bigint)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, private
as $$
declare v_row private.astra_nadi_dispatch_authorizations;
begin
  update private.astra_nadi_dispatch_authorizations a set status='settling',settlement_stars=0
  where a.permit_id=p_permit_id and a.status='authorized'
    and a.expires_at > to_timestamp(p_now_ms::double precision/1000.0)
  returning * into v_row;
  if not found then return null; end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.astra_nadi_authorization_begin_settlement(p_permit_id uuid,p_actual_stars integer)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, private
as $$
declare v_row private.astra_nadi_dispatch_authorizations;
begin
  select * into v_row from private.astra_nadi_dispatch_authorizations where permit_id=p_permit_id for update;
  if not found then return null; end if;
  if v_row.status='settled' then
    return jsonb_build_object('alreadySettled',true,'result',v_row.settlement_result);
  end if;
  if p_actual_stars is null or p_actual_stars<0 or p_actual_stars>v_row.reserved_stars then
    raise exception 'Invalid NADI settlement amount' using errcode='22023';
  end if;
  if v_row.status='settling' and v_row.settlement_stars<>p_actual_stars then return null; end if;
  if v_row.status not in ('authorized','consumed','settling') then return null; end if;
  update private.astra_nadi_dispatch_authorizations set status='settling',settlement_stars=p_actual_stars
    where permit_id=p_permit_id returning * into v_row;
  return jsonb_build_object('alreadySettled',false,'record',to_jsonb(v_row));
end;
$$;

create or replace function public.astra_nadi_authorization_complete_settlement(
  p_permit_id uuid,p_result jsonb,p_settled_at_ms bigint
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, private
as $$
declare v_row private.astra_nadi_dispatch_authorizations;
begin
  update private.astra_nadi_dispatch_authorizations set status='settled',settlement_result=p_result,
    settled_at=to_timestamp(p_settled_at_ms::double precision/1000.0)
  where permit_id=p_permit_id and status='settling' returning * into v_row;
  if not found then
    select * into v_row from private.astra_nadi_dispatch_authorizations where permit_id=p_permit_id;
    if found and v_row.status='settled' then return to_jsonb(v_row); end if;
    raise exception 'NADI authorization settlement state conflict' using errcode='55000';
  end if;
  return to_jsonb(v_row);
end;
$$;

-- The public RPC names are only callable by service_role. Browser roles have no
-- access to the private tables or these function entry points.
revoke all on function public.astra_nadi_get_or_create_account_ref(uuid,text) from public,anon,authenticated;
revoke all on function public.astra_nadi_bind_account_ref(text,uuid) from public,anon,authenticated;
revoke all on function public.astra_nadi_reserve_stars(text,uuid,integer) from public,anon,authenticated;
revoke all on function public.astra_nadi_settle_stars(text,uuid,integer) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_create(jsonb) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_get(uuid) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_get_by_request_id(text) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_consume(uuid,jsonb,bigint) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_revoke(uuid,bigint) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_begin_settlement(uuid,integer) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_complete_settlement(uuid,jsonb,bigint) from public,anon,authenticated;
grant execute on function public.astra_nadi_get_or_create_account_ref(uuid,text) to service_role;
grant execute on function public.astra_nadi_bind_account_ref(text,uuid) to service_role;
grant execute on function public.astra_nadi_reserve_stars(text,uuid,integer) to service_role;
grant execute on function public.astra_nadi_settle_stars(text,uuid,integer) to service_role;
grant execute on function public.astra_nadi_authorization_create(jsonb) to service_role;
grant execute on function public.astra_nadi_authorization_get(uuid) to service_role;
grant execute on function public.astra_nadi_authorization_get_by_request_id(text) to service_role;
grant execute on function public.astra_nadi_authorization_consume(uuid,jsonb,bigint) to service_role;
grant execute on function public.astra_nadi_authorization_revoke(uuid,bigint) to service_role;
grant execute on function public.astra_nadi_authorization_begin_settlement(uuid,integer) to service_role;
grant execute on function public.astra_nadi_authorization_complete_settlement(uuid,jsonb,bigint) to service_role;

comment on table private.astra_nadi_dispatch_authorizations is
  'Durable one-time NADI permits. User identity and Stars reservation linkage remain server-side; no browser or community worker access.';
 then
    raise exception 'Invalid NADI account reference request' using errcode='22023';
  end if;
  insert into private.astra_nadi_account_refs(account_ref,user_id)
    values(p_candidate_ref,p_user_id)
  on conflict(user_id) do update set user_id=excluded.user_id
  returning account_ref into v_account_ref;
  return v_account_ref;
end;
$;

-- Reserve exact Stars against the existing per-account cooldown ledger.
-- Identity is resolved from the opaque account reference, never supplied as user_id.
create or replace function public.astra_nadi_reserve_stars(
  p_account_ref text, p_reservation_id uuid, p_stars integer
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, private, auth
as $$
declare
  v_user uuid; v_plan text; v_limit integer; v_now timestamptz := clock_timestamp();
  v_row private.astra_nova_credit_accounts; v_available integer;
begin
  select user_id into v_user from private.astra_nadi_account_refs where account_ref = p_account_ref;
  if v_user is null then raise exception 'NADI account reference not found' using errcode = 'P0002'; end if;
  if p_reservation_id is null or p_stars is null or p_stars not between 1 and 50000 then
    raise exception 'Invalid NADI Stars reservation' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_user::text), 20481);
  if exists (select 1 from private.astra_nova_credit_reservations where reservation_id = p_reservation_id) then
    raise exception 'NADI Stars reservation identifier already used' using errcode = '23505';
  end if;
  select case when exists (
    select 1 from public.astra_user_plans p where p.user_id = v_user and p.plan = 'premium'
  ) then 'paid' else 'free' end into v_plan;
  v_limit := case when v_plan = 'paid' then 10000 else 5000 end;
  insert into private.astra_nova_credit_accounts(user_id,plan_tier,neuron_limit)
  values (v_user,v_plan,v_limit) on conflict (user_id) do nothing;
  select * into v_row from private.astra_nova_credit_accounts where user_id = v_user for update;
  if v_row.cooldown_until is not null and v_row.cooldown_until <= v_now then
    update private.astra_nova_credit_accounts set plan_tier=v_plan, neuron_limit=v_limit,
      used_neurons=0,reserved_neurons=0,cooldown_started_at=null,cooldown_until=null,updated_at=v_now
      where user_id=v_user returning * into v_row;
  else
    update private.astra_nova_credit_accounts set plan_tier=v_plan,neuron_limit=v_limit,updated_at=v_now
      where user_id=v_user returning * into v_row;
  end if;
  if v_row.cooldown_until is not null and v_row.cooldown_until > v_now then
    return jsonb_build_object('allowed',false,'reservedStars',0,'cooldownActive',true,'resetAt',v_row.cooldown_until);
  end if;
  v_available := greatest(0,v_row.neuron_limit-v_row.used_neurons-v_row.reserved_neurons);
  if v_available < p_stars then
    return jsonb_build_object('allowed',false,'reservedStars',0,'cooldownActive',false,'remainingStars',v_available);
  end if;
  insert into private.astra_nova_credit_reservations(
    reservation_id,user_id,quota_date,reserved_credits,ledger_version
  ) values (p_reservation_id,v_user,(v_now at time zone 'UTC')::date,p_stars,2);
  update private.astra_nova_credit_accounts set reserved_neurons=reserved_neurons+p_stars,updated_at=v_now
    where user_id=v_user returning * into v_row;
  return jsonb_build_object('allowed',true,'reservedStars',p_stars,'plan',v_row.plan_tier,
    'remainingStars',greatest(0,v_row.neuron_limit-v_row.used_neurons-v_row.reserved_neurons),
    'cooldownActive',false);
end;
$$;

-- Idempotent settlement/refund. The caller supplies account_ref + reservation UUID;
-- the user identity is resolved server-side and cross-account reservations are rejected.
create or replace function public.astra_nadi_settle_stars(
  p_account_ref text, p_reservation_id uuid, p_actual_stars integer
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, private, auth
as $$
declare
  v_user uuid; v_res private.astra_nova_credit_reservations;
  v_account private.astra_nova_credit_accounts; v_actual integer;
  v_now timestamptz := clock_timestamp(); v_cooldown interval;
begin
  select user_id into v_user from private.astra_nadi_account_refs where account_ref=p_account_ref;
  if v_user is null then raise exception 'NADI account reference not found' using errcode='P0002'; end if;
  if p_reservation_id is null or p_actual_stars is null or p_actual_stars < 0 then
    raise exception 'Invalid NADI Stars settlement' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_user::text),20481);
  select * into v_res from private.astra_nova_credit_reservations
    where reservation_id=p_reservation_id and user_id=v_user for update;
  if not found then raise exception 'NADI Stars reservation not found' using errcode='P0002'; end if;
  if v_res.status='settled' then
    select * into v_account from private.astra_nova_credit_accounts where user_id=v_user;
    return jsonb_build_object('settled',true,'alreadySettled',true,
      'chargedStars',v_res.settled_credits,
      'remainingStars',greatest(0,v_account.neuron_limit-v_account.used_neurons-v_account.reserved_neurons),
      'resetAt',v_account.cooldown_until);
  end if;
  if v_res.ledger_version <> 2 then raise exception 'Unsupported NADI Stars ledger version' using errcode='55000'; end if;
  select * into v_account from private.astra_nova_credit_accounts where user_id=v_user for update;
  if not found then raise exception 'NADI Stars account missing' using errcode='P0002'; end if;
  v_actual := least(p_actual_stars,v_res.reserved_credits);
  update private.astra_nova_credit_accounts set
    reserved_neurons=greatest(0,reserved_neurons-v_res.reserved_credits),
    used_neurons=used_neurons+v_actual,updated_at=v_now
    where user_id=v_user returning * into v_account;
  if v_account.cooldown_until is null and v_account.used_neurons >= v_account.neuron_limit then
    v_cooldown := case when v_account.plan_tier='paid' then interval '10 hours' else interval '24 hours' end;
    update private.astra_nova_credit_accounts set cooldown_started_at=v_now,
      cooldown_until=v_now+v_cooldown,updated_at=v_now where user_id=v_user returning * into v_account;
  end if;
  update private.astra_nova_credit_reservations set status='settled',settled_credits=v_actual,settled_at=v_now
    where reservation_id=p_reservation_id and user_id=v_user;
  return jsonb_build_object('settled',true,'alreadySettled',false,'chargedStars',v_actual,
    'remainingStars',greatest(0,v_account.neuron_limit-v_account.used_neurons-v_account.reserved_neurons),
    'resetAt',v_account.cooldown_until);
end;
$$;

create or replace function public.astra_nadi_authorization_create(p_record jsonb)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, private, auth
as $$
declare v_user uuid; v_row private.astra_nadi_dispatch_authorizations;
begin
  if jsonb_typeof(p_record)<>'object' then raise exception 'Invalid NADI authorization record' using errcode='22023'; end if;
  select user_id into v_user from private.astra_nadi_account_refs where account_ref=p_record->>'accountRef';
  if v_user is null then raise exception 'NADI account reference not found' using errcode='P0002'; end if;
  if not exists (
    select 1 from private.astra_nova_credit_reservations r
    where r.reservation_id=(p_record->>'reservationId')::uuid
      and r.user_id=v_user and r.reserved_credits=(p_record->>'reservedStars')::integer
      and r.status='reserved' and r.ledger_version=2
  ) then raise exception 'NADI Stars reservation binding invalid' using errcode='23503'; end if;
  insert into private.astra_nadi_dispatch_authorizations(
    permit_id,receipt_id,account_ref,user_id,reservation_id,request_id,model_id,model_revision,
    payload_sha256,reserved_stars,expires_at,status
  ) values (
    (p_record->>'permitId')::uuid,p_record->>'receiptId',p_record->>'accountRef',v_user,
    (p_record->>'reservationId')::uuid,p_record->>'requestId',p_record->>'modelId',
    p_record->>'modelRevision',p_record->>'payloadSha256',(p_record->>'reservedStars')::integer,
    to_timestamp((p_record->>'expiresAt')::double precision/1000.0),p_record->>'status'
  ) returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.astra_nadi_authorization_get(p_permit_id uuid)
returns jsonb language sql security invoker set search_path = pg_catalog, private
as $$ select to_jsonb(a) from private.astra_nadi_dispatch_authorizations a where a.permit_id=p_permit_id $$;

create or replace function public.astra_nadi_authorization_get_by_request_id(p_request_id text)
returns jsonb language sql security invoker set search_path = pg_catalog, private
as $$ select to_jsonb(a) from private.astra_nadi_dispatch_authorizations a where a.request_id=p_request_id $$;

create or replace function public.astra_nadi_authorization_consume(p_permit_id uuid,p_binding jsonb,p_now_ms bigint)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, private
as $$
declare v_row private.astra_nadi_dispatch_authorizations;
begin
  update private.astra_nadi_dispatch_authorizations a set status='consumed',consumed_at=clock_timestamp()
  where a.permit_id=p_permit_id and a.status='authorized'
    and a.expires_at > to_timestamp(p_now_ms::double precision/1000.0)
    and a.request_id=p_binding->>'requestId' and a.model_id=p_binding->>'modelId'
    and a.model_revision=p_binding->>'modelRevision' and a.payload_sha256=p_binding->>'payloadSha256'
  returning * into v_row;
  if not found then return null; end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.astra_nadi_authorization_revoke(p_permit_id uuid,p_now_ms bigint)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, private
as $$
declare v_row private.astra_nadi_dispatch_authorizations;
begin
  update private.astra_nadi_dispatch_authorizations a set status='settling',settlement_stars=0
  where a.permit_id=p_permit_id and a.status='authorized'
    and a.expires_at > to_timestamp(p_now_ms::double precision/1000.0)
  returning * into v_row;
  if not found then return null; end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.astra_nadi_authorization_begin_settlement(p_permit_id uuid,p_actual_stars integer)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, private
as $$
declare v_row private.astra_nadi_dispatch_authorizations;
begin
  select * into v_row from private.astra_nadi_dispatch_authorizations where permit_id=p_permit_id for update;
  if not found then return null; end if;
  if v_row.status='settled' then
    return jsonb_build_object('alreadySettled',true,'result',v_row.settlement_result);
  end if;
  if p_actual_stars is null or p_actual_stars<0 or p_actual_stars>v_row.reserved_stars then
    raise exception 'Invalid NADI settlement amount' using errcode='22023';
  end if;
  if v_row.status='settling' and v_row.settlement_stars<>p_actual_stars then return null; end if;
  if v_row.status not in ('authorized','consumed','settling') then return null; end if;
  update private.astra_nadi_dispatch_authorizations set status='settling',settlement_stars=p_actual_stars
    where permit_id=p_permit_id returning * into v_row;
  return jsonb_build_object('alreadySettled',false,'record',to_jsonb(v_row));
end;
$$;

create or replace function public.astra_nadi_authorization_complete_settlement(
  p_permit_id uuid,p_result jsonb,p_settled_at_ms bigint
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, private
as $$
declare v_row private.astra_nadi_dispatch_authorizations;
begin
  update private.astra_nadi_dispatch_authorizations set status='settled',settlement_result=p_result,
    settled_at=to_timestamp(p_settled_at_ms::double precision/1000.0)
  where permit_id=p_permit_id and status='settling' returning * into v_row;
  if not found then
    select * into v_row from private.astra_nadi_dispatch_authorizations where permit_id=p_permit_id;
    if found and v_row.status='settled' then return to_jsonb(v_row); end if;
    raise exception 'NADI authorization settlement state conflict' using errcode='55000';
  end if;
  return to_jsonb(v_row);
end;
$$;

-- The public RPC names are only callable by service_role. Browser roles have no
-- access to the private tables or these function entry points.
revoke all on function public.astra_nadi_bind_account_ref(text,uuid) from public,anon,authenticated;
revoke all on function public.astra_nadi_reserve_stars(text,uuid,integer) from public,anon,authenticated;
revoke all on function public.astra_nadi_settle_stars(text,uuid,integer) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_create(jsonb) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_get(uuid) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_get_by_request_id(text) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_consume(uuid,jsonb,bigint) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_revoke(uuid,bigint) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_begin_settlement(uuid,integer) from public,anon,authenticated;
revoke all on function public.astra_nadi_authorization_complete_settlement(uuid,jsonb,bigint) from public,anon,authenticated;
grant execute on function public.astra_nadi_bind_account_ref(text,uuid) to service_role;
grant execute on function public.astra_nadi_reserve_stars(text,uuid,integer) to service_role;
grant execute on function public.astra_nadi_settle_stars(text,uuid,integer) to service_role;
grant execute on function public.astra_nadi_authorization_create(jsonb) to service_role;
grant execute on function public.astra_nadi_authorization_get(uuid) to service_role;
grant execute on function public.astra_nadi_authorization_get_by_request_id(text) to service_role;
grant execute on function public.astra_nadi_authorization_consume(uuid,jsonb,bigint) to service_role;
grant execute on function public.astra_nadi_authorization_revoke(uuid,bigint) to service_role;
grant execute on function public.astra_nadi_authorization_begin_settlement(uuid,integer) to service_role;
grant execute on function public.astra_nadi_authorization_complete_settlement(uuid,jsonb,bigint) to service_role;

comment on table private.astra_nadi_dispatch_authorizations is
  'Durable one-time NADI permits. User identity and Stars reservation linkage remain server-side; no browser or community worker access.';
