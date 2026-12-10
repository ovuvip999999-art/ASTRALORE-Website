-- ASTRA Storage Engine: Supabase-backed chunk objects.
-- Each chunk is a separate private object below the platform's per-object cap.
-- The shared cap is 800 MB, leaving headroom inside the Supabase Free 1 GB project quota.

alter table private.astra_attachment_storage_guard
  drop constraint if exists astra_attachment_storage_guard_reserved_bytes_check;
alter table private.astra_attachment_storage_guard
  drop constraint if exists astra_attachment_storage_guard_ceiling_bytes_check;

alter table private.astra_attachment_storage_guard
  add constraint astra_attachment_storage_guard_reserved_bytes_check
    check (reserved_bytes between 0 and 800000000);
alter table private.astra_attachment_storage_guard
  add constraint astra_attachment_storage_guard_ceiling_bytes_check
    check (ceiling_bytes = 800000000);

update private.astra_attachment_storage_guard
set ceiling_bytes = 800000000,
    updated_at = now()
where singleton = true;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('astra-attachment-chunks', 'astra-attachment-chunks', false, 10485760, array['application/octet-stream'])
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['application/octet-stream'];

create or replace function public.astra_can_write_attachment_chunk(p_name text, p_metadata jsonb)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $fn$
declare
  v_parts text[];
  v_file_size bigint;
  v_part_number integer;
  v_part_count integer;
  v_expected_size bigint;
begin
  if auth.uid() is null or p_name is null or p_metadata is null then return false; end if;
  v_parts := string_to_array(p_name, '/');
  if cardinality(v_parts) <> 4
     or v_parts[1] <> auth.uid()::text
     or v_parts[2] !~ '^[0-9a-f-]{36}

drop policy if exists "ASTRA users read own attachment chunks" on storage.objects;
create policy "ASTRA users read own attachment chunks"
on storage.objects for select to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "ASTRA users replace own attachment chunks" on storage.objects;
create policy "ASTRA users replace own attachment chunks"
on storage.objects for update to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  bucket_id = 'astra-attachment-chunks'
  and public.astra_can_write_attachment_chunk(name, metadata)
);

drop policy if exists "ASTRA users delete own attachment chunks" on storage.objects;
create policy "ASTRA users delete own attachment chunks"
on storage.objects for delete to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
);


create or replace function public.astra_list_stale_attachment_uploads(p_user_id uuid)
returns table (object_key text)
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized'; end if;
  return query
    select u.object_key
    from private.astra_attachment_uploads u
    where u.user_id = p_user_id
      and u.status = 'uploading'
      and u.created_at < now() - interval '8 days';
end;
$$;

revoke all on function public.astra_list_stale_attachment_uploads(uuid) from public, anon;
grant execute on function public.astra_list_stale_attachment_uploads(uuid) to authenticated;

     or v_parts[3] !~ '^[0-9a-f-]{36}

drop policy if exists "ASTRA users read own attachment chunks" on storage.objects;
create policy "ASTRA users read own attachment chunks"
on storage.objects for select to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "ASTRA users replace own attachment chunks" on storage.objects;
create policy "ASTRA users replace own attachment chunks"
on storage.objects for update to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "ASTRA users delete own attachment chunks" on storage.objects;
create policy "ASTRA users delete own attachment chunks"
on storage.objects for delete to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
);


create or replace function public.astra_list_stale_attachment_uploads(p_user_id uuid)
returns table (object_key text)
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized'; end if;
  return query
    select u.object_key
    from private.astra_attachment_uploads u
    where u.user_id = p_user_id
      and u.status = 'uploading'
      and u.created_at < now() - interval '8 days';
end;
$$;

revoke all on function public.astra_list_stale_attachment_uploads(uuid) from public, anon;
grant execute on function public.astra_list_stale_attachment_uploads(uuid) to authenticated;

     or v_parts[4] !~ '^part-[0-9]{3}

drop policy if exists "ASTRA users read own attachment chunks" on storage.objects;
create policy "ASTRA users read own attachment chunks"
on storage.objects for select to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "ASTRA users replace own attachment chunks" on storage.objects;
create policy "ASTRA users replace own attachment chunks"
on storage.objects for update to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "ASTRA users delete own attachment chunks" on storage.objects;
create policy "ASTRA users delete own attachment chunks"
on storage.objects for delete to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
);


create or replace function public.astra_list_stale_attachment_uploads(p_user_id uuid)
returns table (object_key text)
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized'; end if;
  return query
    select u.object_key
    from private.astra_attachment_uploads u
    where u.user_id = p_user_id
      and u.status = 'uploading'
      and u.created_at < now() - interval '8 days';
end;
$$;

revoke all on function public.astra_list_stale_attachment_uploads(uuid) from public, anon;
grant execute on function public.astra_list_stale_attachment_uploads(uuid) to authenticated;

     or coalesce((p_metadata->>'size')::bigint, -1) < 1 then
    return false;
  end if;

  v_part_number := substring(v_parts[4] from 6)::integer;
  select u.size_bytes into v_file_size
  from private.astra_attachment_uploads u
  where u.id = v_parts[3]::uuid
    and u.user_id = auth.uid()
    and u.conversation_id = v_parts[2]::uuid
    and u.status = 'uploading';

  if not found then return false; end if;
  v_part_count := ceil(v_file_size::numeric / 10485760)::integer;
  if v_part_number < 1 or v_part_number > v_part_count or v_part_count > 50 then return false; end if;
  v_expected_size := case
    when v_part_number = v_part_count then v_file_size - (v_part_count - 1) * 10485760
    else 10485760
  end;
  return (p_metadata->>'size')::bigint = v_expected_size;
exception when others then
  return false;
end;
$fn$;

revoke all on function public.astra_can_write_attachment_chunk(text, jsonb) from public, anon;
grant execute on function public.astra_can_write_attachment_chunk(text, jsonb) to authenticated;

drop policy if exists "ASTRA users upload own attachment chunks" on storage.objects;
create policy "ASTRA users upload own attachment chunks"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'astra-attachment-chunks'
  and public.astra_can_write_attachment_chunk(name, metadata)
);

drop policy if exists "ASTRA users read own attachment chunks" on storage.objects;
create policy "ASTRA users read own attachment chunks"
on storage.objects for select to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "ASTRA users replace own attachment chunks" on storage.objects;
create policy "ASTRA users replace own attachment chunks"
on storage.objects for update to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "ASTRA users delete own attachment chunks" on storage.objects;
create policy "ASTRA users delete own attachment chunks"
on storage.objects for delete to authenticated
using (
  bucket_id = 'astra-attachment-chunks'
  and (storage.foldername(name))[1] = auth.uid()::text
);


create or replace function public.astra_list_stale_attachment_uploads(p_user_id uuid)
returns table (object_key text)
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized'; end if;
  return query
    select u.object_key
    from private.astra_attachment_uploads u
    where u.user_id = p_user_id
      and u.status = 'uploading'
      and u.created_at < now() - interval '8 days';
end;
$$;

revoke all on function public.astra_list_stale_attachment_uploads(uuid) from public, anon;
grant execute on function public.astra_list_stale_attachment_uploads(uuid) to authenticated;
