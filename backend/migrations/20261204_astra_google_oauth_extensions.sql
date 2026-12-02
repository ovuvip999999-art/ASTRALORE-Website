-- Idempotent schema additions required by the Google OAuth Worker routes.
alter table public.astra_oauth_transactions
  add column if not exists consumed_at timestamptz;

alter table public.astra_oauth_token_vault
  add column if not exists account_label text;

comment on column public.astra_oauth_transactions.consumed_at
  is 'Set atomically by the Worker when a callback claims this one-time OAuth transaction.';

comment on column public.astra_oauth_token_vault.account_label
  is 'Verified Google email returned by OpenID userinfo; never a credential.';
