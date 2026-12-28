-- Nova coding-agent durable workspaces.
-- Worker-only writes; authenticated users can read only their own workspace snapshots.

create table if not exists public.astra_nova_workspaces (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default 'Nova project' check (char_length(name) between 1 and 80),
  revision integer not null default 0 check (revision >= 0),
  files jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint astra_nova_workspace_files_array check (jsonb_typeof(files) = 'array'),
  constraint astra_nova_workspace_file_count check (jsonb_array_length(files) <= 5000),
  constraint astra_nova_workspace_size check (pg_column_size(files) <= 2600000)
);

create index if not exists astra_nova_workspaces_owner_updated_idx
  on public.astra_nova_workspaces (user_id, updated_at desc);

alter table public.astra_nova_workspaces enable row level security;
revoke all on table public.astra_nova_workspaces from anon, authenticated;
grant select on table public.astra_nova_workspaces to authenticated;
drop policy if exists "Nova users read their own workspaces" on public.astra_nova_workspaces;
create policy "Nova users read their own workspaces"
  on public.astra_nova_workspaces for select to authenticated
  using ((select auth.uid()) = user_id);

create table if not exists public.astra_nova_workspace_checkpoints (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.astra_nova_workspaces(id) on delete cascade,
  source_revision integer not null check (source_revision >= 0),
  files jsonb not null,
  created_at timestamptz not null default now(),
  constraint astra_nova_checkpoint_files_array check (jsonb_typeof(files) = 'array'),
  constraint astra_nova_checkpoint_size check (pg_column_size(files) <= 2600000)
);

create index if not exists astra_nova_checkpoints_owner_workspace_idx
  on public.astra_nova_workspace_checkpoints (user_id, workspace_id, created_at desc);

alter table public.astra_nova_workspace_checkpoints enable row level security;
revoke all on table public.astra_nova_workspace_checkpoints from anon, authenticated;
grant select on table public.astra_nova_workspace_checkpoints to authenticated;
drop policy if exists "Nova users read their own workspace checkpoints" on public.astra_nova_workspace_checkpoints;
create policy "Nova users read their own workspace checkpoints"
  on public.astra_nova_workspace_checkpoints for select to authenticated
  using ((select auth.uid()) = user_id);

-- Keep bounded rollback history: the newest 20 checkpoints per workspace.
create or replace function private.trim_astra_nova_workspace_checkpoints()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  delete from public.astra_nova_workspace_checkpoints as checkpoint_row
  where checkpoint_row.id in (
    select candidate.id
    from public.astra_nova_workspace_checkpoints candidate
    where candidate.user_id = new.user_id
      and candidate.workspace_id = new.workspace_id
    order by candidate.created_at desc, candidate.id desc
    offset 20
  );
  return new;
end;
$$;

revoke all on function private.trim_astra_nova_workspace_checkpoints() from public, anon, authenticated;
drop trigger if exists trim_astra_nova_workspace_checkpoints_after_insert on public.astra_nova_workspace_checkpoints;
create trigger trim_astra_nova_workspace_checkpoints_after_insert
  after insert on public.astra_nova_workspace_checkpoints
  for each row execute function private.trim_astra_nova_workspace_checkpoints();
