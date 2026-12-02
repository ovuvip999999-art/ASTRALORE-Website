-- ASTRA connected-app metadata only.
-- OAuth credentials/tokens are deliberately NOT stored in this table.
create table if not exists public.astra_user_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id text not null check (provider_id in ('google', 'github')),
  external_account_id text not null check (length(external_account_id) between 1 and 180),
  account_label text not null check (length(account_label) between 1 and 160),
  granted_permissions text[] not null default '{}'::text[],
  status text not null default 'connected'
    check (status in ('connected', 'revoked', 'error')),
  connected_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (user_id, provider_id, external_account_id),
  constraint astra_user_connections_permissions_valid check (
    cardinality(granted_permissions) <= 3
    and granted_permissions <@ array['network.read', 'files.read', 'account.read']::text[]
  )
);

alter table public.astra_user_connections enable row level security;

drop policy if exists "Users can read their own ASTRA connections" on public.astra_user_connections;
create policy "Users can read their own ASTRA connections"
  on public.astra_user_connections for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own ASTRA connections" on public.astra_user_connections;
create policy "Users can create their own ASTRA connections"
  on public.astra_user_connections for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own ASTRA connections" on public.astra_user_connections;
create policy "Users can update their own ASTRA connections"
  on public.astra_user_connections for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.astra_user_connections to authenticated;
revoke all on public.astra_user_connections from anon;
