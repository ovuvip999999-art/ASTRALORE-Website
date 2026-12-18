-- Enable GitHub OAuth credentials in the private provider-neutral vault.
alter table public.astra_oauth_transactions
  drop constraint if exists astra_oauth_transactions_provider_id_check;
alter table public.astra_oauth_transactions
  add constraint astra_oauth_transactions_provider_id_check
  check (provider_id in ('google','github'));

alter table public.astra_oauth_token_vault
  drop constraint if exists astra_oauth_token_vault_provider_id_check;
alter table public.astra_oauth_token_vault
  add constraint astra_oauth_token_vault_provider_id_check
  check (provider_id in ('google','github'));

-- GitHub OAuth Apps can issue non-expiring tokens unless token expiration is enabled.
alter table public.astra_oauth_token_vault
  alter column token_expires_at drop not null;
