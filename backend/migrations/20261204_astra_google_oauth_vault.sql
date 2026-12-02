-- Private OAuth transaction and encrypted credential storage.
create table if not exists public.astra_oauth_transactions (
  id uuid primary key default gen_random_uuid(),
  nonce_hash text not null unique check (length(nonce_hash) = 64),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id text not null check (provider_id = 'google'),
  encrypted_pkce_verifier text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists astra_oauth_transactions_expiry_idx on public.astra_oauth_transactions(expires_at);
create table if not exists public.astra_oauth_token_vault (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id text not null check (provider_id = 'google'),
  external_account_id text not null,
  encrypted_token_payload text not null,
  token_scopes text[] not null default '{}'::text[],
  token_expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active','revoked','error')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,provider_id,external_account_id)
);
alter table public.astra_oauth_transactions enable row level security;
alter table public.astra_oauth_token_vault enable row level security;
revoke all on public.astra_oauth_transactions from anon, authenticated;
revoke all on public.astra_oauth_token_vault from anon, authenticated;
-- Only the Worker may access these tables using a server-side secret. No Data API grants are exposed.
