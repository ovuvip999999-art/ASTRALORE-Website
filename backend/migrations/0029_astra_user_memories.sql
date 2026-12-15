-- ASTRA account-scoped long-term memory.
-- Apply this migration in the Supabase SQL Editor before enabling cloud memory.
begin;

create table if not exists public.astra_user_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  text varchar(240) not null check (length(btrim(text)) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists astra_user_memories_user_text_unique
  on public.astra_user_memories (user_id, lower(text));

create index if not exists astra_user_memories_user_updated_idx
  on public.astra_user_memories (user_id, updated_at desc);

alter table public.astra_user_memories enable row level security;

-- New public-schema tables are not automatically exposed on recent Supabase projects.
-- Grant only the authenticated role; RLS below enforces per-account ownership.
revoke all on table public.astra_user_memories from anon, authenticated;
grant select, insert, update, delete on table public.astra_user_memories to authenticated;

drop policy if exists "Users can read their own ASTRA memories" on public.astra_user_memories;
create policy "Users can read their own ASTRA memories"
  on public.astra_user_memories for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own ASTRA memories" on public.astra_user_memories;
create policy "Users can insert their own ASTRA memories"
  on public.astra_user_memories for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own ASTRA memories" on public.astra_user_memories;
create policy "Users can update their own ASTRA memories"
  on public.astra_user_memories for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own ASTRA memories" on public.astra_user_memories;
create policy "Users can delete their own ASTRA memories"
  on public.astra_user_memories for delete
  to authenticated
  using ((select auth.uid()) = user_id);

commit;
