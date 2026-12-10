-- ASTRA large document attachments stored in private Cloudflare R2 multipart objects.
-- The database enforces per-file plan limits and an 8 GB application-wide storage ceiling.
-- The ceiling is intentionally below R2's 10 GB-month free storage allowance.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.astra_attachment_storage_guard (
  singleton boolean primary key default true check (singleton),
  reserved_bytes bigint not null default 0 check (reserved_bytes between 0 and 8000000000),
  ceiling_bytes bigint not null default 8000000000 check (ceiling_bytes = 8000000000),
  updated_at timestamptz not null default now()
);

insert into private.astra_attachment_storage_guard (singleton, reserved_bytes, ceiling_bytes)
values (true, 0, 8000000000)
on conflict (singleton) do nothing;

create table if not exists private.astra_attachment_uploads (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.astra_conversations(id) on delete cascade,
  object_key text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 240),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 500000000),
  upload_id text,
  status text not null default 'uploading' check (status in ('uploading', 'complete')),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists astra_attachment_uploads_user_conversation_idx
  on private.astra_attachment_uploads (user_id, conversation_id, created_at desc);

alter table private.astra_attachment_storage_guard enable row level security;
alter table private.astra_attachment_uploads enable row level security;
revoke all on all tables in schema private from public, anon, authenticated;

create or replace function public.astra_reserve_attachment_upload(
  p_user_id uuid,
  p_conversation_id uuid,
  p_attachment_id uuid,
  p_file_name text,
  p_mime_type text,
  p_size_bytes bigint
)
returns table (allowed boolean, error text, object_key text, plan text)
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_plan text := 'free';
  v_limit bigint := 70000000;
  v_used bigint := 0;
  v_ceiling bigint := 8000000000;
  v_key text;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'Not authorized';
  end if;

  if p_file_name is null or char_length(btrim(p_file_name)) not between 1 and 240
     or position('/' in p_file_name) > 0
     or position(chr(92) in p_file_name) > 0
     or p_file_name ~ '[[:cntrl:]]' then
    return query select false, 'Choose a valid file name.', null::text, 'free'::text;
    return;
  end if;

  if p_mime_type is null or p_mime_type not in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/plain',
    'text/csv',
    'text/markdown',
    'application/octet-stream'
  ) then
    return query select false, 'This file format is not supported for document analysis.', null::text, 'free'::text;
    return;
  end if;

  if p_size_bytes is null or p_size_bytes < 1 then
    return query select false, 'The file is empty or its size is invalid.', null::text, 'free'::text;
    return;
  end if;

  select coalesce(
    (select p.plan from public.astra_user_plans p where p.user_id = p_user_id),
    'free'
  ) into v_plan;

  v_limit := case when v_plan = 'premium' then 500000000 else 70000000 end;
  if p_size_bytes > v_limit then
    return query select false,
      'This file exceeds your plan''s ' || (v_limit / 1000000)::text || ' MB per-file limit.',
      null::text, v_plan;
    return;
  end if;

  if not exists (
    select 1 from public.astra_conversations c
    where c.id = p_conversation_id and c.user_id = p_user_id
  ) then
    return query select false, 'The conversation does not belong to this account.', null::text, v_plan;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtext('astra-attachment-storage-global')::bigint);
  select g.reserved_bytes, g.ceiling_bytes
    into v_used, v_ceiling
    from private.astra_attachment_storage_guard g
    where g.singleton = true
    for update;

  if v_used + p_size_bytes > v_ceiling then
    return query select false, 'ASTRA has reached its shared free-storage safety ceiling. Try again after stored files are removed.', null::text, v_plan;
    return;
  end if;

  v_key := p_user_id::text || '/' || p_conversation_id::text || '/' || p_attachment_id::text;
  insert into private.astra_attachment_uploads (
    id, user_id, conversation_id, object_key, file_name, mime_type, size_bytes
  ) values (
    p_attachment_id, p_user_id, p_conversation_id, v_key, btrim(p_file_name), p_mime_type, p_size_bytes
  );

  update private.astra_attachment_storage_guard
  set reserved_bytes = reserved_bytes + p_size_bytes, updated_at = now()
  where singleton = true;

  return query select true, null::text, v_key, v_plan;
end;
$$;

create or replace function public.astra_set_attachment_upload_id(
  p_user_id uuid,
  p_attachment_id uuid,
  p_upload_id text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized'; end if;
  if p_upload_id is null or char_length(p_upload_id) not between 1 and 1024 then return false; end if;
  update private.astra_attachment_uploads
  set upload_id = p_upload_id
  where id = p_attachment_id and user_id = p_user_id and status = 'uploading';
  return found;
end;
$$;

create or replace function public.astra_get_attachment_upload(
  p_user_id uuid,
  p_attachment_id uuid
)
returns table (
  user_id uuid,
  conversation_id uuid,
  object_key text,
  upload_id text,
  size_bytes bigint,
  status text,
  file_name text,
  mime_type text
)
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized'; end if;
  return query
    select u.user_id, u.conversation_id, u.object_key, u.upload_id,
           u.size_bytes, u.status, u.file_name, u.mime_type
    from private.astra_attachment_uploads u
    where u.id = p_attachment_id and u.user_id = p_user_id;
end;
$$;

create or replace function public.astra_complete_attachment_upload(
  p_user_id uuid,
  p_attachment_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized'; end if;
  update private.astra_attachment_uploads
  set status = 'complete', completed_at = coalesce(completed_at, now())
  where id = p_attachment_id and user_id = p_user_id and status in ('uploading', 'complete');
  return found;
end;
$$;

create or replace function public.astra_cancel_attachment_upload(
  p_user_id uuid,
  p_attachment_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_size bigint;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized'; end if;
  perform pg_advisory_xact_lock(hashtext('astra-attachment-storage-global')::bigint);
  select u.size_bytes into v_size
  from private.astra_attachment_uploads u
  where u.id = p_attachment_id and u.user_id = p_user_id and u.status = 'uploading'
  for update;
  if not found then return false; end if;

  delete from private.astra_attachment_uploads
  where id = p_attachment_id and user_id = p_user_id and status = 'uploading';
  if not found then return false; end if;

  update private.astra_attachment_storage_guard
  set reserved_bytes = greatest(0, reserved_bytes - v_size), updated_at = now()
  where singleton = true;
  return true;
end;
$$;

create or replace function public.astra_cleanup_stale_attachment_uploads(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_released bigint := 0;
  v_count integer := 0;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized'; end if;
  perform pg_advisory_xact_lock(hashtext('astra-attachment-storage-global')::bigint);
  with stale as (
    delete from private.astra_attachment_uploads u
    where u.user_id = p_user_id
      and u.status = 'uploading'
      and u.created_at < now() - interval '8 days'
    returning u.size_bytes
  )
  select coalesce(sum(size_bytes), 0), count(*)::integer
    into v_released, v_count
    from stale;
  if v_released > 0 then
    update private.astra_attachment_storage_guard
    set reserved_bytes = greatest(0, reserved_bytes - v_released), updated_at = now()
    where singleton = true;
  end if;
  return v_count;
end;
$$;

revoke all on function public.astra_reserve_attachment_upload(uuid, uuid, uuid, text, text, bigint) from public, anon;
revoke all on function public.astra_set_attachment_upload_id(uuid, uuid, text) from public, anon;
revoke all on function public.astra_get_attachment_upload(uuid, uuid) from public, anon;
revoke all on function public.astra_complete_attachment_upload(uuid, uuid) from public, anon;
revoke all on function public.astra_cancel_attachment_upload(uuid, uuid) from public, anon;
revoke all on function public.astra_cleanup_stale_attachment_uploads(uuid) from public, anon;

grant execute on function public.astra_reserve_attachment_upload(uuid, uuid, uuid, text, text, bigint) to authenticated;
grant execute on function public.astra_set_attachment_upload_id(uuid, uuid, text) to authenticated;
grant execute on function public.astra_get_attachment_upload(uuid, uuid) to authenticated;
grant execute on function public.astra_complete_attachment_upload(uuid, uuid) to authenticated;
grant execute on function public.astra_cancel_attachment_upload(uuid, uuid) to authenticated;
grant execute on function public.astra_cleanup_stale_attachment_uploads(uuid) to authenticated;


create or replace function public.astra_list_conversation_attachments(
  p_user_id uuid,
  p_conversation_id uuid
)
returns table (
  id uuid,
  object_key text,
  upload_id text,
  size_bytes bigint,
  status text
)
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized'; end if;
  if not exists (
    select 1 from public.astra_conversations c
    where c.id = p_conversation_id and c.user_id = p_user_id
  ) then raise exception 'Conversation not found'; end if;
  return query
    select u.id, u.object_key, u.upload_id, u.size_bytes, u.status
    from private.astra_attachment_uploads u
    where u.user_id = p_user_id and u.conversation_id = p_conversation_id;
end;
$$;

create or replace function public.astra_delete_conversation_attachments(
  p_user_id uuid,
  p_conversation_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_released bigint := 0;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized'; end if;
  if not exists (
    select 1 from public.astra_conversations c
    where c.id = p_conversation_id and c.user_id = p_user_id
  ) then raise exception 'Conversation not found'; end if;

  perform pg_advisory_xact_lock(hashtext('astra-attachment-storage-global')::bigint);
  with removed as (
    delete from private.astra_attachment_uploads u
    where u.user_id = p_user_id and u.conversation_id = p_conversation_id
    returning u.size_bytes
  )
  select coalesce(sum(size_bytes), 0) into v_released from removed;

  if v_released > 0 then
    update private.astra_attachment_storage_guard
    set reserved_bytes = greatest(0, reserved_bytes - v_released), updated_at = now()
    where singleton = true;
  end if;
  return v_released;
end;
$$;

revoke all on function public.astra_list_conversation_attachments(uuid, uuid) from public, anon;
revoke all on function public.astra_delete_conversation_attachments(uuid, uuid) from public, anon;
grant execute on function public.astra_list_conversation_attachments(uuid, uuid) to authenticated;
grant execute on function public.astra_delete_conversation_attachments(uuid, uuid) to authenticated;
