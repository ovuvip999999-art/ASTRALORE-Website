-- Private, bounded event stream for ASTRA Live Operations.
-- Events contain operational metadata only; prompts, tokens and file contents are never stored.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists public.astra_live_operations_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in (
    'agent_plan_started',
    'agent_plan_completed',
    'agent_plan_failed'
  )),
  component text not null check (component ~ '^[a-z][a-z0-9_-]{1,47}$'),
  status text not null check (status in ('started', 'succeeded', 'failed')),
  duration_ms integer check (duration_ms is null or duration_ms between 0 and 600000),
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 2048),
  created_at timestamptz not null default now()
);

create index if not exists astra_live_operations_user_created_idx
  on public.astra_live_operations_events (user_id, created_at desc, id desc);

alter table public.astra_live_operations_events enable row level security;
revoke all on table public.astra_live_operations_events from public, anon, authenticated;
grant select, insert, delete on table public.astra_live_operations_events to service_role;

-- Keep the event stream bounded per account so this observability feature
-- cannot grow without limit on the free development database.
create or replace function private.trim_astra_live_operations_events()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  delete from public.astra_live_operations_events
  where id in (
    select id
    from public.astra_live_operations_events
    where user_id = new.user_id
    order by created_at desc, id desc
    offset 500
  );
  return null;
end;
$$;

revoke all on function private.trim_astra_live_operations_events() from public, anon, authenticated;
drop trigger if exists trim_astra_live_operations_events_after_insert
  on public.astra_live_operations_events;
create trigger trim_astra_live_operations_events_after_insert
  after insert on public.astra_live_operations_events
  for each row execute function private.trim_astra_live_operations_events();
