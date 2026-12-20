#!/usr/bin/env bash
set -euo pipefail

: "${PGPASSWORD:?PGPASSWORD is required}"
psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key);
do $role_setup$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
end
$role_setup$;
insert into auth.users (id) values ('123e4567-e89b-42d3-a456-426614174000')
on conflict (id) do nothing;
SQL

psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f backend/migrations/20261220_astra_live_operations.sql

psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.astra_live_operations_events'::regclass) then
    raise exception 'Live Operations event table must have row-level security enabled';
  end if;
  if has_table_privilege('anon', 'public.astra_live_operations_events', 'select') or
     has_table_privilege('authenticated', 'public.astra_live_operations_events', 'select') then
    raise exception 'Client roles must not read the service-only Live Operations table';
  end if;
  if not has_table_privilege('service_role', 'public.astra_live_operations_events', 'select') or
     not has_table_privilege('service_role', 'public.astra_live_operations_events', 'insert') or
     not has_table_privilege('service_role', 'public.astra_live_operations_events', 'delete') then
    raise exception 'Service role must be able to read and write Live Operations events';
  end if;
end
$$;

set role service_role;
insert into public.astra_live_operations_events (user_id,event_type,component,status)
select '123e4567-e89b-42d3-a456-426614174000',
       'agent_plan_completed','agent_runtime','succeeded'
from generate_series(1, 501);
reset role;

do $$
declare
  event_count integer;
begin
  select count(*) into event_count
  from public.astra_live_operations_events
  where user_id = '123e4567-e89b-42d3-a456-426614174000';
  if event_count <> 500 then
    raise exception 'Expected 500 retained Live Operations events, found %', event_count;
  end if;
end
$$;
SQL
