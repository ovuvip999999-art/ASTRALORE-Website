-- ASTRA Cloud provider: Supabase Storage with 5 MiB objects and provider-independent metadata.
-- Reuses the existing shared 800 MB reservation guard used by ASTRA attachments.
create schema if not exists private;

create table if not exists private.astra_storage_files (
  upload_id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null check (length(file_name) between 1 and 240),
  mime_type text not null check (length(mime_type) between 1 and 160),
  size_bytes bigint not null check (size_bytes between 1 and 500000000),
  chunk_bytes integer not null check (chunk_bytes = 5242880),
  chunk_count integer not null check (chunk_count between 1 and 96),
  chunk_hashes jsonb not null default '{}'::jsonb check (jsonb_typeof(chunk_hashes) = 'object'),
  status text not null default 'uploading' check (status in ('uploading','complete')),
  manifest_sha256 text check (manifest_sha256 is null or manifest_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check ((status = 'uploading' and completed_at is null) or
         (status = 'complete' and completed_at is not null and manifest_sha256 is not null))
);
create index if not exists astra_storage_files_owner_created_idx
  on private.astra_storage_files(owner_id, created_at desc);
alter table private.astra_storage_files enable row level security;
revoke all on private.astra_storage_files from public, anon, authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('astra-storage-core','astra-storage-core',false,5242880,array['application/octet-stream'])
on conflict (id) do update set public=false,file_size_limit=5242880,allowed_mime_types=array['application/octet-stream'];

-- This permissive policy unintentionally grants anon/authenticated access to every bucket
-- except the generated-assets bucket, overriding owner-specific policies. Remove it.
drop policy if exists "ASTRA generated assets remain server private" on storage.objects;

create or replace function private.astra_storage_reserve_upload(
  p_upload_id uuid,p_file_name text,p_mime_type text,p_size_bytes bigint,
  p_chunk_bytes integer,p_max_reserved_bytes bigint,p_account_limit_bytes bigint
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog,private,public,auth
as $$
declare
  v_owner uuid := auth.uid();
  v_guard private.astra_attachment_storage_guard%rowtype;
  v_record private.astra_storage_files%rowtype;
  v_plan text := 'free';
  v_file_limit bigint := 70000000;
  v_account_limit bigint := 1000000000;
  v_account_used bigint := 0;
begin
  if v_owner is null then raise exception 'Authentication required'; end if;
  if p_upload_id is null or p_file_name is null
     or length(btrim(p_file_name)) not between 1 and 240
     or position('/' in p_file_name)>0 or position(chr(92) in p_file_name)>0
     or p_mime_type is null or length(p_mime_type)>160
     or p_size_bytes not between 1 and 500000000
     or p_chunk_bytes<>5242880 or p_max_reserved_bytes<>800000000 then
    raise exception 'Invalid storage metadata';
  end if;

  select coalesce((select p.plan from public.astra_user_plans p where p.user_id=v_owner),'free')
    into v_plan;
  v_file_limit := case when v_plan='premium' then 500000000 else 70000000 end;
  v_account_limit := case when v_plan='premium' then 10000000000 else 1000000000 end;
  if p_size_bytes>v_file_limit then
    return jsonb_build_object('allowed',false,'error','FILE_LIMIT');
  end if;
  if p_account_limit_bytes<>v_account_limit then
    raise exception 'Account quota policy mismatch';
  end if;

  -- The same row lock serializes attachment and Cloud reservations.
  select * into v_guard from private.astra_attachment_storage_guard
   where singleton=true for update;
  select
    coalesce((select sum(a.size_bytes) from private.astra_attachment_uploads a where a.user_id=v_owner),0) +
    coalesce((select sum(f.size_bytes) from private.astra_storage_files f where f.owner_id=v_owner),0)
    into v_account_used;
  if v_account_used+p_size_bytes>v_account_limit then
    return jsonb_build_object('allowed',false,'error','ACCOUNT_STORAGE_QUOTA');
  end if;
  if v_guard.reserved_bytes+p_size_bytes>least(v_guard.ceiling_bytes,p_max_reserved_bytes) then
    return jsonb_build_object('allowed',false,'error','SHARED_STORAGE_CAPACITY');
  end if;

  insert into private.astra_storage_files(upload_id,owner_id,file_name,mime_type,size_bytes,chunk_bytes,chunk_count)
  values(p_upload_id,v_owner,btrim(p_file_name),lower(p_mime_type),p_size_bytes,p_chunk_bytes,
         ceil(p_size_bytes::numeric/p_chunk_bytes)::integer)
  returning * into v_record;
  update private.astra_attachment_storage_guard
    set reserved_bytes=reserved_bytes+p_size_bytes,updated_at=now() where singleton=true;
  return jsonb_build_object('allowed',true,'record',to_jsonb(v_record));
end
$$;

create or replace function private.astra_storage_get_upload(p_upload_id uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,private,auth
as $$
declare v_record private.astra_storage_files%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_record from private.astra_storage_files
   where upload_id=p_upload_id and owner_id=auth.uid();
  if not found then return null; end if;
  return to_jsonb(v_record);
end
$$;

create or replace function private.astra_storage_record_chunk(p_upload_id uuid,p_chunk_index integer,p_sha256 text)
returns boolean language plpgsql security definer
set search_path=pg_catalog,private,auth
as $$
declare v_record private.astra_storage_files%rowtype; v_old text; v_key text;
begin
  if auth.uid() is null or p_sha256 !~ '^[a-f0-9]{64}$' then return false; end if;
  select * into v_record from private.astra_storage_files
   where upload_id=p_upload_id and owner_id=auth.uid() and status='uploading' for update;
  if not found or p_chunk_index<0 or p_chunk_index>=v_record.chunk_count then return false; end if;
  v_key:=p_chunk_index::text; v_old:=v_record.chunk_hashes->>v_key;
  if v_old is not null and v_old<>p_sha256 then raise exception 'Chunk checksum conflict'; end if;
  update private.astra_storage_files set chunk_hashes=jsonb_set(chunk_hashes,array[v_key],to_jsonb(p_sha256),true)
   where upload_id=p_upload_id and owner_id=auth.uid();
  return true;
end
$$;

create or replace function private.astra_storage_complete_upload(p_upload_id uuid,p_manifest_sha256 text)
returns boolean language plpgsql security definer
set search_path=pg_catalog,private,auth,storage
as $$
declare v_record private.astra_storage_files%rowtype; v_count integer; v_index integer;
begin
  if auth.uid() is null or p_manifest_sha256 !~ '^[a-f0-9]{64}$' then return false; end if;
  select * into v_record from private.astra_storage_files
   where upload_id=p_upload_id and owner_id=auth.uid() for update;
  if not found then return false; end if;
  if v_record.status='complete' then return v_record.manifest_sha256=p_manifest_sha256; end if;
  select count(*) into v_count from jsonb_object_keys(v_record.chunk_hashes);
  if v_count<>v_record.chunk_count then return false; end if;
  for v_index in 0..v_record.chunk_count-1 loop
    if not (v_record.chunk_hashes ? v_index::text) or not exists(
      select 1 from storage.objects o where o.bucket_id='astra-storage-core'
       and o.name=auth.uid()::text||'/'||p_upload_id::text||'/'||lpad(v_index::text,4,'0')
    ) then return false; end if;
  end loop;
  update private.astra_storage_files set status='complete',manifest_sha256=p_manifest_sha256,completed_at=now()
   where upload_id=p_upload_id and owner_id=auth.uid();
  return true;
end
$$;

create or replace function private.astra_storage_release_upload(p_upload_id uuid)
returns boolean language plpgsql security definer
set search_path=pg_catalog,private,auth,storage
as $$
declare v_record private.astra_storage_files%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_record from private.astra_storage_files
   where upload_id=p_upload_id and owner_id=auth.uid() for update;
  if not found then return false; end if;
  if exists(select 1 from storage.objects o where o.bucket_id='astra-storage-core'
    and o.name like auth.uid()::text||'/'||p_upload_id::text||'/%') then return false; end if;
  delete from private.astra_storage_files where upload_id=p_upload_id and owner_id=auth.uid();
  update private.astra_attachment_storage_guard
    set reserved_bytes=greatest(0,reserved_bytes-v_record.size_bytes),updated_at=now() where singleton=true;
  return true;
end
$$;

create or replace function private.astra_storage_get_usage()
returns jsonb language plpgsql security definer
set search_path=pg_catalog,private,auth
as $$
declare v_owner uuid:=auth.uid(); v_used bigint;
begin
  if v_owner is null then raise exception 'Authentication required'; end if;
  select coalesce((select sum(a.size_bytes) from private.astra_attachment_uploads a where a.user_id=v_owner),0) +
         coalesce((select sum(f.size_bytes) from private.astra_storage_files f where f.owner_id=v_owner),0)
    into v_used;
  return jsonb_build_object('totalAccountedBytes',v_used);
end
$$;

create or replace function private.astra_storage_get_capacity()
returns jsonb language plpgsql security definer
set search_path=pg_catalog,private,auth
as $$
declare v_guard private.astra_attachment_storage_guard%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_guard from private.astra_attachment_storage_guard where singleton=true;
  return jsonb_build_object('reservedBytes',v_guard.reserved_bytes,'maxReservedBytes',v_guard.ceiling_bytes);
end
$$;

create or replace function private.astra_storage_list_files()
returns jsonb language plpgsql security definer
set search_path=pg_catalog,private,auth
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'uploadId',f.upload_id,'fileName',f.file_name,'mimeType',f.mime_type,
    'sizeBytes',f.size_bytes,'status',f.status,'createdAt',f.created_at,'completedAt',f.completed_at
  ) order by f.created_at desc) from private.astra_storage_files f
    where f.owner_id=auth.uid() and f.status='complete'),'[]'::jsonb);
end
$$;

create or replace function private.astra_storage_object_access(p_name text,p_mode text)
returns boolean language plpgsql security definer
set search_path=pg_catalog,private,auth
as $$
declare v_parts text[]; v_chunk integer; v_allowed boolean;
begin
  if auth.uid() is null or p_name is null or p_mode not in ('write','read','delete') then return false; end if;
  v_parts:=string_to_array(p_name,'/');
  if cardinality(v_parts)<>3 or v_parts[1]<>auth.uid()::text
     or v_parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or v_parts[3] !~ '^[0-9]{4}$' then return false; end if;
  v_chunk:=v_parts[3]::integer;
  select exists(select 1 from private.astra_storage_files f
    where f.owner_id=auth.uid() and f.upload_id=v_parts[2]::uuid and v_chunk<f.chunk_count
      and ((p_mode='write' and f.status='uploading') or
           (p_mode='read' and f.status='complete') or p_mode='delete'))
    into v_allowed;
  return v_allowed;
exception when others then return false;
end
$$;

-- Public RPC wrappers are SECURITY INVOKER; privileged table access stays in non-exposed private functions.
create or replace function public.astra_storage_reserve_upload(
 p_upload_id uuid,p_file_name text,p_mime_type text,p_size_bytes bigint,
 p_chunk_bytes integer,p_max_reserved_bytes bigint,p_account_limit_bytes bigint
) returns jsonb language sql security invoker set search_path=pg_catalog,private
as $$ select private.astra_storage_reserve_upload($1,$2,$3,$4,$5,$6,$7) $$;
create or replace function public.astra_storage_get_upload(p_upload_id uuid)
returns jsonb language sql security invoker set search_path=pg_catalog,private
as $$ select private.astra_storage_get_upload($1) $$;
create or replace function public.astra_storage_record_chunk(p_upload_id uuid,p_chunk_index integer,p_sha256 text)
returns boolean language sql security invoker set search_path=pg_catalog,private
as $$ select private.astra_storage_record_chunk($1,$2,$3) $$;
create or replace function public.astra_storage_complete_upload(p_upload_id uuid,p_manifest_sha256 text)
returns boolean language sql security invoker set search_path=pg_catalog,private
as $$ select private.astra_storage_complete_upload($1,$2) $$;
create or replace function public.astra_storage_release_upload(p_upload_id uuid)
returns boolean language sql security invoker set search_path=pg_catalog,private
as $$ select private.astra_storage_release_upload($1) $$;
create or replace function public.astra_storage_get_usage()
returns jsonb language sql security invoker set search_path=pg_catalog,private
as $$ select private.astra_storage_get_usage() $$;
create or replace function public.astra_storage_get_capacity()
returns jsonb language sql security invoker set search_path=pg_catalog,private
as $$ select private.astra_storage_get_capacity() $$;
create or replace function public.astra_storage_list_files()
returns jsonb language sql security invoker set search_path=pg_catalog,private
as $$ select private.astra_storage_list_files() $$;

grant usage on schema private to authenticated;
grant execute on function private.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint,bigint) to authenticated;
grant execute on function private.astra_storage_get_upload(uuid) to authenticated;
grant execute on function private.astra_storage_record_chunk(uuid,integer,text) to authenticated;
grant execute on function private.astra_storage_complete_upload(uuid,text) to authenticated;
grant execute on function private.astra_storage_release_upload(uuid) to authenticated;
grant execute on function private.astra_storage_get_usage() to authenticated;
grant execute on function private.astra_storage_get_capacity() to authenticated;
grant execute on function private.astra_storage_list_files() to authenticated;
grant execute on function private.astra_storage_object_access(text,text) to authenticated;
revoke all on function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint,bigint) from public,anon;
revoke all on function public.astra_storage_get_upload(uuid) from public,anon;
revoke all on function public.astra_storage_record_chunk(uuid,integer,text) from public,anon;
revoke all on function public.astra_storage_complete_upload(uuid,text) from public,anon;
revoke all on function public.astra_storage_release_upload(uuid) from public,anon;
revoke all on function public.astra_storage_get_usage() from public,anon;
revoke all on function public.astra_storage_get_capacity() from public,anon;
revoke all on function public.astra_storage_list_files() from public,anon;
grant execute on function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint,bigint) to authenticated;
grant execute on function public.astra_storage_get_upload(uuid) to authenticated;
grant execute on function public.astra_storage_record_chunk(uuid,integer,text) to authenticated;
grant execute on function public.astra_storage_complete_upload(uuid,text) to authenticated;
grant execute on function public.astra_storage_release_upload(uuid) to authenticated;
grant execute on function public.astra_storage_get_usage() to authenticated;
grant execute on function public.astra_storage_get_capacity() to authenticated;
grant execute on function public.astra_storage_list_files() to authenticated;

drop policy if exists "ASTRA storage core upload own chunks" on storage.objects;
create policy "ASTRA storage core upload own chunks" on storage.objects
 for insert to authenticated with check (bucket_id='astra-storage-core' and private.astra_storage_object_access(name,'write'));
drop policy if exists "ASTRA storage core read own chunks" on storage.objects;
create policy "ASTRA storage core read own chunks" on storage.objects
 for select to authenticated using (bucket_id='astra-storage-core' and private.astra_storage_object_access(name,'read'));
drop policy if exists "ASTRA storage core delete own chunks" on storage.objects;
create policy "ASTRA storage core delete own chunks" on storage.objects
 for delete to authenticated using (bucket_id='astra-storage-core' and private.astra_storage_object_access(name,'delete'));

-- Enforce the same account-wide quota across conversation attachments and Cloud files.
create or replace function public.astra_reserve_attachment_upload(
  p_user_id uuid,p_conversation_id uuid,p_attachment_id uuid,p_file_name text,p_mime_type text,p_size_bytes bigint
) returns table(allowed boolean,error text,object_key text,plan text)
language plpgsql security definer
set search_path=pg_catalog,public,private,auth
as $$
declare
  v_plan text:='free'; v_limit bigint:=70000000; v_account_limit bigint:=1000000000;
  v_account_used bigint:=0; v_used bigint:=0; v_ceiling bigint:=800000000; v_key text;
begin
  if auth.uid() is null or auth.uid()<>p_user_id then raise exception 'Not authorized'; end if;
  if p_file_name is null or char_length(btrim(p_file_name)) not between 1 and 240
     or position('/' in p_file_name)>0 or position(chr(92) in p_file_name)>0
     or p_file_name ~ '[[:cntrl:]]' then
    return query select false,'Choose a valid file name.',null::text,'free'::text; return;
  end if;
  if p_mime_type is null or p_mime_type not in (
    'application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel',
    'text/plain','text/csv','text/markdown','application/octet-stream'
  ) then
    return query select false,'This file format is not supported for document analysis.',null::text,'free'::text; return;
  end if;
  if p_size_bytes is null or p_size_bytes<1 then
    return query select false,'The file is empty or its size is invalid.',null::text,'free'::text; return;
  end if;
  select coalesce((select p.plan from public.astra_user_plans p where p.user_id=p_user_id),'free') into v_plan;
  v_limit:=case when v_plan='premium' then 500000000 else 70000000 end;
  v_account_limit:=case when v_plan='premium' then 10000000000 else 1000000000 end;
  if p_size_bytes>v_limit then
    return query select false,'This file exceeds your plan''s '||(v_limit/1000000)::text||' MB per-file limit.',null::text,v_plan; return;
  end if;
  if not exists(select 1 from public.astra_conversations c where c.id=p_conversation_id and c.user_id=p_user_id) then
    return query select false,'The conversation does not belong to this account.',null::text,v_plan; return;
  end if;
  select * into strict v_guard from private.astra_attachment_storage_guard where singleton=true for update;
  select coalesce((select sum(a.size_bytes) from private.astra_attachment_uploads a where a.user_id=p_user_id),0) +
         coalesce((select sum(f.size_bytes) from private.astra_storage_files f where f.owner_id=p_user_id),0)
    into v_account_used;
  if v_account_used+p_size_bytes>v_account_limit then
    return query select false,'Your ASTRA account storage quota is full. Delete files you no longer need.',null::text,v_plan; return;
  end if;
  select reserved_bytes,ceiling_bytes into v_used,v_ceiling from private.astra_attachment_storage_guard where singleton=true;
  if v_used+p_size_bytes>v_ceiling then
    return query select false,'ASTRA has reached its shared free-storage safety ceiling. Try again after stored files are removed.',null::text,v_plan; return;
  end if;
  v_key:=p_user_id::text||'/'||p_conversation_id::text||'/'||p_attachment_id::text;
  insert into private.astra_attachment_uploads(id,user_id,conversation_id,object_key,file_name,mime_type,size_bytes)
  values(p_attachment_id,p_user_id,p_conversation_id,v_key,btrim(p_file_name),p_mime_type,p_size_bytes);
  update private.astra_attachment_storage_guard set reserved_bytes=reserved_bytes+p_size_bytes,updated_at=now() where singleton=true;
  return query select true,null::text,v_key,v_plan;
end
$$;
revoke all on function public.astra_reserve_attachment_upload(uuid,uuid,uuid,text,text,bigint) from public,anon;
grant execute on function public.astra_reserve_attachment_upload(uuid,uuid,uuid,text,text,bigint) to authenticated;

comment on table private.astra_storage_files is
 'ASTRA Cloud logical file metadata. Physical objects are stored as owner-scoped 5 MiB chunks in Supabase Storage; account/global reservations are shared with conversation attachments.';
