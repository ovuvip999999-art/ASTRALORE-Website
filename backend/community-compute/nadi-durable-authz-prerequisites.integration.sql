-- Disposable PostgreSQL fixture matching the Nova Stars migration contract.
create schema if not exists auth;
create table if not exists auth.users(id uuid primary key);
create schema if not exists private;
create table if not exists public.astra_user_plans(
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free' check(plan in ('free','premium')),
  updated_at timestamptz not null default now()
);
create table if not exists private.astra_nova_credit_accounts(
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan_tier text not null check(plan_tier in ('free','paid')),
  neuron_limit integer not null check(neuron_limit in (5000,10000)),
  used_neurons integer not null default 0 check(used_neurons>=0),
  reserved_neurons integer not null default 0 check(reserved_neurons>=0),
  cooldown_started_at timestamptz,
  cooldown_until timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  check((cooldown_started_at is null)=(cooldown_until is null))
);
create table if not exists private.astra_nova_credit_reservations(
  reservation_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  quota_date date not null,
  reserved_credits integer not null check(reserved_credits>0),
  settled_credits integer,
  status text not null default 'reserved' check(status in ('reserved','settled')),
  created_at timestamptz not null default clock_timestamp(),
  settled_at timestamptz,
  ledger_version integer not null default 2
);
insert into auth.users(id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
on conflict do nothing;
insert into public.astra_user_plans(user_id,plan) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','free'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','free')
on conflict(user_id) do update set plan=excluded.plan;
insert into private.astra_nova_credit_accounts(user_id,plan_tier,neuron_limit,used_neurons)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','free',5000,4990)
on conflict(user_id) do update set used_neurons=4990,reserved_neurons=0,
 cooldown_started_at=null,cooldown_until=null;
