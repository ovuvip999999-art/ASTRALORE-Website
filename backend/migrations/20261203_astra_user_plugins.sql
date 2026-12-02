-- ASTRA per-user plugin preferences.
-- Run in the Supabase SQL editor for the ASTRALORE project.
create table if not exists public.astra_user_plugins (
  user_id uuid not null references auth.users(id) on delete cascade,
  tool_id text not null check (tool_id ~ '^[a-z][a-z0-9_]{1,47}$'),
  enabled boolean not null default true,
  granted_permissions text[] not null default '{}'::text[],
  updated_at timestamptz not null default now(),
  primary key (user_id, tool_id),
  constraint astra_user_plugins_permissions_valid check (
    cardinality(granted_permissions) <= 8
    and granted_permissions <@ array[
      'network.read', 'network.write', 'files.read', 'files.write',
      'device.read', 'device.control', 'account.read', 'account.write'
    ]::text[]
  )
);

alter table public.astra_user_plugins enable row level security;

drop policy if exists "Users can read their own ASTRA plugin settings" on public.astra_user_plugins;
create policy "Users can read their own ASTRA plugin settings"
  on public.astra_user_plugins for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own ASTRA plugin settings" on public.astra_user_plugins;
create policy "Users can create their own ASTRA plugin settings"
  on public.astra_user_plugins for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own ASTRA plugin settings" on public.astra_user_plugins;
create policy "Users can update their own ASTRA plugin settings"
  on public.astra_user_plugins for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.astra_user_plugins to authenticated;
revoke all on public.astra_user_plugins from anon;
