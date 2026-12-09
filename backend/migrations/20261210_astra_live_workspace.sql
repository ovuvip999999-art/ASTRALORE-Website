-- ASTRA Live Workspace: per-account cloud quota with chunked Supabase Storage.
-- Quotas are per user's active workspace snapshot, enforced against astra_user_plans.
-- Free: 70 MiB. Premium: 500 MiB. Objects are split into 5 MiB chunks so
-- Free Supabase projects' 50 MB per-object maximum is never exceeded.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists public.astra_live_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  snapshot_id uuid not null,
  chunk_count integer not null check (chunk_count between 1 and 100),
  total_bytes bigint not null check (total_bytes between 1 and 524288000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.astra_live_workspaces enable row level security;
revoke all on table public.astra_live_workspaces from anon, authenticated;
grant select, insert, update, delete on table public.astra_live_workspaces to authenticated;

drop policy if exists "ASTRA users read their own live workspace" on public.astra_live_workspaces;
create policy "ASTRA users read their own live workspace"
  on public.astra_live_workspaces for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "ASTRA users create their own live workspace" on public.astra_live_workspaces;
create policy "ASTRA users create their own live workspace"
  on public.astra_live_workspaces for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "ASTRA users update their own live workspace" on public.astra_live_workspaces;
create policy "ASTRA users update their own live workspace"
  on public.astra_live_workspaces for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "ASTRA users delete their own live workspace" on public.astra_live_workspaces;
create policy "ASTRA users delete their own live workspace"
  on public.astra_live_workspaces for delete to authenticated
  using ((select auth.uid()) = user_id);

create table if not exists public.astra_workspace_upload_reservations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  snapshot_id uuid not null unique,
  chunk_count integer not null check (chunk_count between 1 and 100),
  total_bytes bigint not null check (total_bytes between 1 and 524288000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '2 hours')
);

alter table public.astra_workspace_upload_reservations enable row level security;
revoke all on table public.astra_workspace_upload_reservations from anon, authenticated;
grant select, insert, delete on table public.astra_workspace_upload_reservations to authenticated;

drop policy if exists "ASTRA users read their own workspace upload reservation" on public.astra_workspace_upload_reservations;
create policy "ASTRA users read their own workspace upload reservation"
  on public.astra_workspace_upload_reservations for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "ASTRA users reserve their own workspace upload" on public.astra_workspace_upload_reservations;
create policy "ASTRA users reserve their own workspace upload"
  on public.astra_workspace_upload_reservations for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "ASTRA users cancel their own workspace upload" on public.astra_workspace_upload_reservations;
create policy "ASTRA users cancel their own workspace upload"
  on public.astra_workspace_upload_reservations for delete to authenticated
  using ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('astra-live-workspaces', 'astra-live-workspaces', false, 5242880, array['application/octet-stream'])
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['application/octet-stream'];

drop policy if exists "ASTRA users read their own workspace chunks" on storage.objects;
create policy "ASTRA users read their own workspace chunks"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'astra-live-workspaces'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ASTRA users upload reserved workspace chunks" on storage.objects;
create policy "ASTRA users upload reserved workspace chunks"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'astra-live-workspaces'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.astra_workspace_upload_reservations r
      where r.user_id = (select auth.uid())
        and r.snapshot_id::text = (storage.foldername(name))[2]
        and r.expires_at > now()
    )
  );

drop policy if exists "ASTRA users delete their own workspace chunks" on storage.objects;
create policy "ASTRA users delete their own workspace chunks"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'astra-live-workspaces'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create or replace function private.validate_astra_workspace_reservation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_plan text := 'free';
  v_limit bigint := 73400320;
  v_chunk_size constant bigint := 5242880;
begin
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception 'Workspace reservation owner must match the authenticated account';
  end if;

  select coalesce(p.plan, 'free') into v_plan
  from (select 1) seed
  left join public.astra_user_plans p on p.user_id = new.user_id;

  v_limit := case when v_plan = 'premium' then 524288000 else 73400320 end;

  if new.total_bytes < 1 or new.total_bytes > v_limit then
    raise exception 'ASTRA workspace quota exceeded. Your plan allows % bytes.', v_limit;
  end if;

  if new.chunk_count <> ceil(new.total_bytes::numeric / v_chunk_size)::integer
     or new.chunk_count not between 1 and 100 then
    raise exception 'Invalid workspace chunk count';
  end if;

  if new.expires_at is null or new.expires_at > now() + interval '2 hours' then
    new.expires_at := now() + interval '2 hours';
  end if;
  return new;
end;
$$;

revoke all on function private.validate_astra_workspace_reservation() from public, anon, authenticated;
drop trigger if exists validate_astra_workspace_reservation_before_insert on public.astra_workspace_upload_reservations;
create trigger validate_astra_workspace_reservation_before_insert
  before insert on public.astra_workspace_upload_reservations
  for each row execute function private.validate_astra_workspace_reservation();

create or replace function private.validate_astra_workspace_chunk_upload()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, storage
as $$
declare
  v_user_id uuid;
  v_snapshot_id uuid;
  v_reservation public.astra_workspace_upload_reservations%rowtype;
  v_size bigint;
begin
  if new.bucket_id <> 'astra-live-workspaces' then return new; end if;

  begin
    v_user_id := split_part(new.name, '/', 1)::uuid;
    v_snapshot_id := split_part(new.name, '/', 2)::uuid;
  exception when others then
    raise exception 'Invalid workspace object path';
  end;

  if auth.uid() is null or v_user_id is distinct from auth.uid() then
    raise exception 'Workspace object owner must match the authenticated account';
  end if;

  select * into v_reservation
  from public.astra_workspace_upload_reservations r
  where r.user_id = v_user_id
    and r.snapshot_id = v_snapshot_id
    and r.expires_at > now();

  if not found then raise exception 'Workspace upload reservation is missing or expired'; end if;

  if split_part(new.name, '/', 3) !~ '^chunk-[0-9]{5}\.bin$' then
    raise exception 'Invalid workspace chunk name';
  end if;

  v_size := coalesce(nullif(new.metadata->>'size', '')::bigint, 0);
  if v_size > 5242880 then raise exception 'Workspace chunk exceeds the 5 MiB chunk limit'; end if;
  return new;
end;
$$;

revoke all on function private.validate_astra_workspace_chunk_upload() from public, anon, authenticated;
drop trigger if exists validate_astra_workspace_chunk_upload_before_insert on storage.objects;
create trigger validate_astra_workspace_chunk_upload_before_insert
  before insert on storage.objects
  for each row execute function private.validate_astra_workspace_chunk_upload();

create or replace function private.validate_astra_live_workspace_manifest()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, storage
as $$
declare
  v_reservation public.astra_workspace_upload_reservations%rowtype;
  v_plan text := 'free';
  v_limit bigint := 73400320;
  v_count bigint;
  v_bytes bigint;
  v_index integer;
begin
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception 'Workspace owner must match the authenticated account';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));

  select * into v_reservation
  from public.astra_workspace_upload_reservations r
  where r.user_id = new.user_id
    and r.snapshot_id = new.snapshot_id
    and r.chunk_count = new.chunk_count
    and r.total_bytes = new.total_bytes
    and r.expires_at > now();

  if not found then raise exception 'Workspace upload reservation is missing or expired'; end if;

  select coalesce(p.plan, 'free') into v_plan
  from (select 1) seed
  left join public.astra_user_plans p on p.user_id = new.user_id;

  v_limit := case when v_plan = 'premium' then 524288000 else 73400320 end;
  if new.total_bytes > v_limit then
    raise exception 'ASTRA workspace quota exceeded for the current subscription';
  end if;

  select count(*), coalesce(sum(coalesce(nullif(o.metadata->>'size','')::bigint,0)),0)
    into v_count, v_bytes
  from storage.objects o
  where o.bucket_id = 'astra-live-workspaces'
    and o.name like new.user_id::text || '/' || new.snapshot_id::text || '/%';

  if v_count <> new.chunk_count or v_bytes <> new.total_bytes then
    raise exception 'Workspace chunks are incomplete or their byte count does not match';
  end if;

  for v_index in 0..new.chunk_count - 1 loop
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'astra-live-workspaces'
        and o.name = new.user_id::text || '/' || new.snapshot_id::text || '/chunk-' || lpad(v_index::text,5,'0') || '.bin'
    ) then
      raise exception 'Workspace chunk % is missing', v_index;
    end if;
  end loop;

  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.validate_astra_live_workspace_manifest() from public, anon, authenticated;
drop trigger if exists validate_astra_live_workspace_manifest_before_write on public.astra_live_workspaces;
create trigger validate_astra_live_workspace_manifest_before_write
  before insert or update on public.astra_live_workspaces
  for each row execute function private.validate_astra_live_workspace_manifest();

create or replace function private.consume_astra_workspace_reservation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  delete from public.astra_workspace_upload_reservations
  where user_id = new.user_id and snapshot_id = new.snapshot_id;
  return new;
end;
$$;

revoke all on function private.consume_astra_workspace_reservation() from public, anon, authenticated;
drop trigger if exists consume_astra_workspace_reservation_after_write on public.astra_live_workspaces;
create trigger consume_astra_workspace_reservation_after_write
  after insert or update on public.astra_live_workspaces
  for each row execute function private.consume_astra_workspace_reservation();
