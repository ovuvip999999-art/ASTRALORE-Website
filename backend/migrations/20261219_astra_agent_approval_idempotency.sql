-- Bind each approval to the idempotency key used by the approved operation.
alter table public.astra_agent_approvals
  add column if not exists idempotency_key text;
alter table public.astra_agent_approvals
  add constraint astra_agent_approvals_idempotency_key_valid
  check (idempotency_key is null or idempotency_key ~ '^[A-Za-z0-9_-]{16,128}$');
