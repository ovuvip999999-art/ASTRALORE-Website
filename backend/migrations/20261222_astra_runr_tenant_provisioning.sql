-- Add retry-safe, just-in-time RunR tenant provisioning metadata.
-- Existing manually provisioned active mappings remain valid.
alter table public.astra_runr_tenant_map
  add column if not exists tenant_slug text,
  add column if not exists provisioning_token text,
  add column if not exists provisioning_lease_until timestamptz,
  add column if not exists last_error_code text;
create unique index if not exists astra_runr_tenant_map_tenant_slug_uidx
  on public.astra_runr_tenant_map (tenant_slug) where tenant_slug is not null;
do $
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'astra_runr_tenant_slug_format'
      and conrelid = 'public.astra_runr_tenant_map'::regclass
  ) then
    alter table public.astra_runr_tenant_map
      add constraint astra_runr_tenant_slug_format
      check (tenant_slug is null or tenant_slug ~ '^astra-u-[a-f0-9]{32}
comment on column public.astra_runr_tenant_map.tenant_slug is
  'Deterministic per-account RunR tenant slug used to recover a remote tenant after interrupted provisioning.';
comment on column public.astra_runr_tenant_map.provisioning_lease_until is
  'Short lease that prevents concurrent requests from provisioning the same ASTRA account twice.';
);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'astra_runr_provisioning_token_format'
      and conrelid = 'public.astra_runr_tenant_map'::regclass
  ) then
    alter table public.astra_runr_tenant_map
      add constraint astra_runr_provisioning_token_format
      check (provisioning_token is null or provisioning_token ~ '^[A-Za-z0-9-]{16,100}
comment on column public.astra_runr_tenant_map.tenant_slug is
  'Deterministic per-account RunR tenant slug used to recover a remote tenant after interrupted provisioning.';
comment on column public.astra_runr_tenant_map.provisioning_lease_until is
  'Short lease that prevents concurrent requests from provisioning the same ASTRA account twice.';
);
  end if;
end $;
comment on column public.astra_runr_tenant_map.tenant_slug is
  'Deterministic per-account RunR tenant slug used to recover a remote tenant after interrupted provisioning.';
comment on column public.astra_runr_tenant_map.provisioning_lease_until is
  'Short lease that prevents concurrent requests from provisioning the same ASTRA account twice.';
