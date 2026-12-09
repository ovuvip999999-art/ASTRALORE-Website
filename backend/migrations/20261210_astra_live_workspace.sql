-- ASTRA Live Workspace cloud persistence.
-- Apply this migration to the ASTRALORE Supabase project before enabling Cloud Save.

create table if not exists public.astra_live_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  workspace_state jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint astra_live_workspace_state_shape check (
    jsonb_typeof(workspace_state) = 'object'
    and workspace_state->>'version' = '1'
    and jsonb_typeof(workspace_state->'projects') = 'array'
    and jsonb_typeof(workspace_state->'tasks') = 'array'
    and jsonb_typeof(workspace_state->'notes') = 'array'
    and jsonb_array_length(workspace_state->'projects') <= 2000
    and jsonb_array_length(workspace_state->'tasks') <= 2000
    and jsonb_array_length(workspace_state->'notes') <= 2000
    and pg_column_size(workspace_state) <= 2000000
  )
);

alter table public.astra_live_workspaces enable row level security;
revoke all on table public.astra_live_workspaces from anon, authenticated;
grant select, insert, update, delete on table public.astra_live_workspaces to authenticated;

drop policy if exists "ASTRA users read their own live workspace" on public.astra_live_workspaces;
create policy "ASTRA users read their own live workspace"
  on public.astra_live_workspaces for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "ASTRA users create their own live workspace" on public.astra_live_workspaces;
create policy "ASTRA users create their own live workspace"
  on public.astra_live_workspaces for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "ASTRA users update their own live workspace" on public.astra_live_workspaces;
create policy "ASTRA users update their own live workspace"
  on public.astra_live_workspaces for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "ASTRA users delete their own live workspace" on public.astra_live_workspaces;
create policy "ASTRA users delete their own live workspace"
  on public.astra_live_workspaces for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.validate_astra_live_workspace()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  if new.user_id is distinct from (select auth.uid()) then
    raise exception 'Workspace owner must match the authenticated account';
  end if;

  if jsonb_typeof(new.workspace_state) <> 'object'
     or new.workspace_state->>'version' is distinct from '1'
     or jsonb_typeof(new.workspace_state->'projects') <> 'array'
     or jsonb_typeof(new.workspace_state->'tasks') <> 'array'
     or jsonb_typeof(new.workspace_state->'notes') <> 'array' then
    raise exception 'Workspace state must contain version 1 and project, task and note arrays';
  end if;

  if exists (
       select 1 from jsonb_array_elements(new.workspace_state->'projects') item
       where jsonb_typeof(item) <> 'object'
          or jsonb_typeof(item->'name') is distinct from 'string'
          or char_length(coalesce(item->>'name','')) not between 1 and 100
     )
     or exists (
       select 1 from jsonb_array_elements(new.workspace_state->'tasks') item
       where jsonb_typeof(item) <> 'object'
          or jsonb_typeof(item->'title') is distinct from 'string'
          or char_length(coalesce(item->>'title','')) not between 1 and 180
     )
     or exists (
       select 1 from jsonb_array_elements(new.workspace_state->'notes') item
       where jsonb_typeof(item) <> 'object'
          or jsonb_typeof(item->'title') is distinct from 'string'
          or char_length(coalesce(item->>'title','')) > 140
          or jsonb_typeof(item->'body') is distinct from 'string'
          or char_length(coalesce(item->>'body','')) > 12000
     ) then
    raise exception 'Workspace contains an invalid project, task or note item';
  end if;

  if jsonb_array_length(new.workspace_state->'projects') > 2000
     or jsonb_array_length(new.workspace_state->'tasks') > 2000
     or jsonb_array_length(new.workspace_state->'notes') > 2000
     or pg_column_size(new.workspace_state) > 2000000 then
    raise exception 'Workspace exceeds the cloud storage limits';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.validate_astra_live_workspace() from public, anon, authenticated;
drop trigger if exists validate_astra_live_workspace_before_write on public.astra_live_workspaces;
create trigger validate_astra_live_workspace_before_write
  before insert or update on public.astra_live_workspaces
  for each row execute function public.validate_astra_live_workspace();
