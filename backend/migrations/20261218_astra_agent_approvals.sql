-- Durable exact-input, single-use approvals. Only the Worker service role can access these records.
create table if not exists public.astra_agent_approvals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  app_id text not null check (app_id ~ '^[a-z][a-z0-9_-]{1,47}$'),
  action_id text not null check (action_id ~ '^[a-z][a-z0-9_]{1,47}$'),
  input_hash text not null check (input_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  constraint astra_agent_approvals_expiry_valid check (expires_at > created_at),
  constraint astra_agent_approvals_consumed_valid check (consumed_at is null or consumed_at >= created_at)
);
create index if not exists astra_agent_approvals_user_expiry_idx on public.astra_agent_approvals(user_id,expires_at);
create index if not exists astra_agent_approvals_pending_idx on public.astra_agent_approvals(user_id,app_id,action_id,expires_at) where consumed_at is null;
alter table public.astra_agent_approvals enable row level security;
revoke all on public.astra_agent_approvals from anon,authenticated;
grant all on public.astra_agent_approvals to service_role;
