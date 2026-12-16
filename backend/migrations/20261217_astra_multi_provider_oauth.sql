-- Extend the encrypted OAuth vault and connection metadata to supported providers.
-- Tokens remain encrypted and accessible only to the Worker service role.
alter table public.astra_oauth_transactions
  drop constraint if exists astra_oauth_transactions_provider_id_check;
alter table public.astra_oauth_transactions
  add constraint astra_oauth_transactions_provider_id_check
  check (provider_id in ('google', 'microsoft', 'notion', 'slack'));

alter table public.astra_oauth_token_vault
  drop constraint if exists astra_oauth_token_vault_provider_id_check;
alter table public.astra_oauth_token_vault
  add constraint astra_oauth_token_vault_provider_id_check
  check (provider_id in ('google', 'microsoft', 'notion', 'slack'));

alter table public.astra_user_connections
  drop constraint if exists astra_user_connections_provider_id_check;
alter table public.astra_user_connections
  add constraint astra_user_connections_provider_id_check
  check (provider_id in ('google', 'github', 'microsoft', 'notion', 'slack'));

alter table public.astra_user_connections
  drop constraint if exists astra_user_connections_permissions_valid;
alter table public.astra_user_connections
  add constraint astra_user_connections_permissions_valid check (
    cardinality(granted_permissions) <= 3
    and granted_permissions <@ array['network.read', 'files.read', 'account.read']::text[]
  );
