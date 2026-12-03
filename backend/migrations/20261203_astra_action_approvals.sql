-- ASTRA action-specific, expiring, one-time user approvals.
-- Apply this migration to the ASTRALORE Supabase project before enabling side-effect tools.
create table if not exists public.astra_action_approvals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tool_id text not null check (tool_id ~ '^[a-z][a-z0-9_]{1,47}$'),
  action_input jsonb not null check (
    jsonb_typeof(action_input) = 'object' and pg_column_size(action_input) <= 8000
  ),
  action_hash text not null check (action_hash ~ '^[0-9a-f]{64}$'),
  summary text not null check (char_length(trim(summary)) between 1 and 500),
  status text not null default 'pending'
    check (status in ('pending', 'consumed', 'cancelled')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  consumed_at timestamptz,
  constraint astra_action_approvals_expiry_valid check (
    expires_at > created_at and expires_at <= created_at + interval '5 minutes'
  ),
  constraint astra_action_approvals_consumed_valid check (
    (status = 'consumed' and consumed_at is not null)
    or (status <> 'consumed' and consumed_at is null)
  )
);

create index if not exists astra_action_approvals_user_pending_idx
  on public.astra_action_approvals (user_id, created_at desc)
  where status = 'pending';

alter table public.astra_action_approvals enable row level security;

drop policy if exists "Users can read their own ASTRA action approvals"
  on public.astra_action_approvals;
create policy "Users can read their own ASTRA action approvals"
  on public.astra_action_approvals for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own pending ASTRA action approvals"
  on public.astra_action_approvals;
create policy "Users can create their own pending ASTRA action approvals"
  on public.astra_action_approvals for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and status = 'pending'
    and consumed_at is null
    and expires_at > now()
    and expires_at <= now() + interval '5 minutes'
  );

create or replace function public.astra_guard_action_approval_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
    or new.user_id is distinct from old.user_id
    or new.tool_id is distinct from old.tool_id
    or new.action_input is distinct from old.action_input
    or new.action_hash is distinct from old.action_hash
    or new.summary is distinct from old.summary
    or new.expires_at is distinct from old.expires_at
    or new.created_at is distinct from old.created_at then
    raise exception 'Approval action details are immutable.';
  end if;

  if old.status <> 'pending' or new.status not in ('consumed', 'cancelled') then
    raise exception 'Approval is no longer pending.';
  end if;

  if (new.status = 'consumed' and new.consumed_at is null)
    or (new.status = 'cancelled' and new.consumed_at is not null) then
    raise exception 'Approval transition is invalid.';
  end if;
  return new;
end;
$$;

drop trigger if exists astra_action_approval_immutable
  on public.astra_action_approvals;
create trigger astra_action_approval_immutable
  before update on public.astra_action_approvals
  for each row execute function public.astra_guard_action_approval_update();

revoke all on function public.astra_guard_action_approval_update() from public, anon, authenticated;

drop policy if exists "Users can consume or cancel their own pending ASTRA approvals"
  on public.astra_action_approvals;
create policy "Users can consume or cancel their own pending ASTRA approvals"
  on public.astra_action_approvals for update
  to authenticated
  using (
    (select auth.uid()) = user_id
    and status = 'pending'
    and expires_at > now()
  )
  with check (
    (select auth.uid()) = user_id
    and status in ('consumed', 'cancelled')
  );

grant select, insert, update on public.astra_action_approvals to authenticated;
revoke all on public.astra_action_approvals from anon;
