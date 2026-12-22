-- RunR tenant IDs are server-side routing metadata, never supplied by clients.
-- Each ASTRA account maps to one RunR organization to enforce independent quotas and namespaces.
create table if not exists public.astra_runr_tenant_map (
  user_id uuid primary key references auth.users(id) on delete cascade,
  runr_tenant_id text not null unique,
  status text not null default 'provisioning'
    check (status in ('provisioning', 'active', 'disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint astra_runr_tenant_id_format
    check (runr_tenant_id ~ '^[A-Za-z0-9_-]{1,100}$')
);

create index if not exists astra_runr_tenant_map_status_idx
  on public.astra_runr_tenant_map (status);

alter table public.astra_runr_tenant_map enable row level security;
revoke all on public.astra_runr_tenant_map from anon, authenticated;
grant all on public.astra_runr_tenant_map to service_role;

comment on table public.astra_runr_tenant_map is
  'Private ASTRA-account to RunR-tenant mapping. Only the trusted backend service role may read or write it.';
