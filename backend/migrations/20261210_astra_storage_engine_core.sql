create schema if not exists private;
create table if not exists private.astra_storage_guard(singleton boolean primary key default true check(singleton),reserved_bytes bigint not null default 0 check(reserved_bytes between 0 and 800000000),ceiling_bytes bigint not null default 800000000 check(ceiling_bytes=800000000),updated_at timestamptz not null default now());
insert into private.astra_storage_guard(singleton) values(true) on conflict do nothing;
create table if not exists private.astra_storage_files(
 upload_id uuid primary key, owner_id uuid not null references auth.users(id) on delete cascade,
 file_name text not null check(length(file_name) between 1 and 240), mime_type text not null check(length(mime_type) between 1 and 160),
 size_bytes bigint not null check(size_bytes between 1 and 500000000), chunk_bytes integer not null check(chunk_bytes=5242880),
 chunk_count integer not null check(chunk_count between 1 and 96), chunk_hashes jsonb not null default '{}'::jsonb check(jsonb_typeof(chunk_hashes)='object'),
 status text not null default 'uploading' check(status in('uploading','complete')),
 manifest_sha256 text check(manifest_sha256 is null or manifest_sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default now(), completed_at timestamptz,
 check((status='uploading' and completed_at is null) or (status='complete' and completed_at is not null and manifest_sha256 is not null))
);
create index if not exists astra_storage_files_owner_created_idx on private.astra_storage_files(owner_id,created_at desc);
alter table private.astra_storage_guard enable row level security;
alter table private.astra_storage_files enable row level security;
revoke all on private.astra_storage_guard,private.astra_storage_files from public,anon,authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('astra-storage-core','astra-storage-core',false,5242880,array['application/octet-stream']) on conflict(id) do update set public=false,file_size_limit=5242880,allowed_mime_types=array['application/octet-stream'];

create or replace function public.astra_storage_reserve_upload(p_upload_id uuid,p_file_name text,p_mime_type text,p_size_bytes bigint,p_chunk_bytes integer,p_max_reserved_bytes bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,private,auth as $$
declare v_owner uuid:=auth.uid(); v_guard private.astra_storage_guard%rowtype; v_record private.astra_storage_files%rowtype; v_plan text:='free'; v_plan_limit bigint:=70000000;
begin
 if v_owner is null then raise exception 'Authentication required'; end if;
 if p_upload_id is null or p_file_name is null or length(btrim(p_file_name)) not between 1 and 240 or p_file_name ~ '[/\\\\]' or p_mime_type is null or length(p_mime_type)>160 or p_size_bytes not between 1 and 500000000 or p_chunk_bytes<>5242880 or p_max_reserved_bytes<>800000000 then raise exception 'Invalid storage metadata'; end if;
 select coalesce((select p.plan from public.astra_user_plans p where p.user_id=v_owner),'free') into v_plan;
 v_plan_limit:=case when v_plan='premium' then 500000000 else 70000000 end;
 if p_size_bytes>v_plan_limit then raise exception 'ASTRA plan file limit exceeded: % bytes allowed',v_plan_limit; end if;
 select * into v_guard from private.astra_storage_guard where singleton for update;
 if v_guard.reserved_bytes+p_size_bytes>least(v_guard.ceiling_bytes,p_max_reserved_bytes) then return jsonb_build_object('allowed',false,'error','Shared ASTRA storage capacity is full.'); end if;
 insert into private.astra_storage_files(upload_id,owner_id,file_name,mime_type,size_bytes,chunk_bytes,chunk_count) values(p_upload_id,v_owner,btrim(p_file_name),lower(p_mime_type),p_size_bytes,p_chunk_bytes,ceil(p_size_bytes::numeric/p_chunk_bytes)::integer) returning * into v_record;
 update private.astra_storage_guard set reserved_bytes=reserved_bytes+p_size_bytes,updated_at=now() where singleton;
 return jsonb_build_object('allowed',true,'record',to_jsonb(v_record));
end $$;

create or replace function public.astra_storage_get_upload(p_upload_id uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,private,auth as $$
declare v_record private.astra_storage_files%rowtype;
begin if auth.uid() is null then raise exception 'Authentication required'; end if; select * into v_record from private.astra_storage_files where upload_id=p_upload_id and owner_id=auth.uid(); if not found then return null; end if; return to_jsonb(v_record); end $$;

create or replace function public.astra_storage_record_chunk(p_upload_id uuid,p_chunk_index integer,p_sha256 text) returns boolean language plpgsql security definer set search_path=pg_catalog,public,private,auth as $$
declare v_record private.astra_storage_files%rowtype; v_old text; v_key text;
begin
 if auth.uid() is null or p_sha256 !~ '^[a-f0-9]{64}$' then return false; end if;
 select * into v_record from private.astra_storage_files where upload_id=p_upload_id and owner_id=auth.uid() and status='uploading' for update;
 if not found or p_chunk_index<0 or p_chunk_index>=v_record.chunk_count then return false; end if;
 v_key:=p_chunk_index::text; v_old:=v_record.chunk_hashes->>v_key;
 if v_old is not null and v_old<>p_sha256 then raise exception 'Chunk checksum conflict'; end if;
 update private.astra_storage_files set chunk_hashes=jsonb_set(chunk_hashes,array[v_key],to_jsonb(p_sha256),true) where upload_id=p_upload_id and owner_id=auth.uid(); return true;
end $$;

create or replace function public.astra_storage_complete_upload(p_upload_id uuid,p_manifest_sha256 text) returns boolean language plpgsql security definer set search_path=pg_catalog,public,private,auth as $$
declare
 v_record private.astra_storage_files%rowtype;
 v_count integer;
 v_index integer;
begin
 if auth.uid() is null or p_manifest_sha256 !~ '^[a-f0-9]{64}$' then return false; end if;
 select * into v_record
 from private.astra_storage_files
 where upload_id=p_upload_id and owner_id=auth.uid()
 for update;
 if not found then return false; end if;
 if v_record.status='complete' then return v_record.manifest_sha256=p_manifest_sha256; end if;
 select count(*) into v_count from jsonb_object_keys(v_record.chunk_hashes);
 if v_count<>v_record.chunk_count then return false; end if;
 for v_index in 0..v_record.chunk_count-1 loop
   if not (v_record.chunk_hashes ? v_index::text) or not exists (
     select 1 from storage.objects o
     where o.bucket_id='astra-storage-core'
       and o.name=(auth.uid()::text || '/' || p_upload_id::text || '/' || lpad(v_index::text,4,'0'))
   ) then return false; end if;
 end loop;
 update private.astra_storage_files
 set status='complete',manifest_sha256=p_manifest_sha256,completed_at=now()
 where upload_id=p_upload_id and owner_id=auth.uid();
 return true;
end $$;

create or replace function public.astra_storage_release_upload(p_upload_id uuid) returns boolean language plpgsql security definer set search_path=pg_catalog,public,private,auth as $$
declare v_record private.astra_storage_files%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into v_record from private.astra_storage_files where upload_id=p_upload_id and owner_id=auth.uid() for update;
 if not found then return false; end if;
 if exists(select 1 from storage.objects where bucket_id='astra-storage-core' and name like auth.uid()::text || '/' || p_upload_id::text || '/%') then return false; end if;
 delete from private.astra_storage_files where upload_id=p_upload_id and owner_id=auth.uid();
 update private.astra_storage_guard set reserved_bytes=greatest(0,reserved_bytes-v_record.size_bytes),updated_at=now() where singleton; return true;
end $$;

revoke all on function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint) from public,anon;
revoke all on function public.astra_storage_get_upload(uuid) from public,anon;
revoke all on function public.astra_storage_record_chunk(uuid,integer,text) from public,anon;
revoke all on function public.astra_storage_complete_upload(uuid,text) from public,anon;
revoke all on function public.astra_storage_release_upload(uuid) from public,anon;
grant execute on function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint) to authenticated;
grant execute on function public.astra_storage_get_upload(uuid) to authenticated;
grant execute on function public.astra_storage_record_chunk(uuid,integer,text) to authenticated;
grant execute on function public.astra_storage_complete_upload(uuid,text) to authenticated;
grant execute on function public.astra_storage_release_upload(uuid) to authenticated;

create or replace function public.astra_storage_object_access(p_name text,p_mode text)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,private,auth,storage as $$
declare v_parts text[]; v_chunk integer; v_allowed boolean;
begin
 if auth.uid() is null or p_name is null or p_mode not in ('write','read','delete') then return false; end if;
 v_parts:=string_to_array(p_name,'/');
 if cardinality(v_parts)<>3 or v_parts[1]<>auth.uid()::text
   or v_parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   or length(v_parts[3])<>4 or v_parts[3] !~ '^[0-9]+' then return false; end if;
 v_chunk:=v_parts[3]::integer;
 select exists(select 1 from private.astra_storage_files f
   where f.owner_id=auth.uid() and f.upload_id=v_parts[2]::uuid
   and v_chunk<f.chunk_count and (p_mode<>'write' or f.status='uploading'))
 into v_allowed;
 return v_allowed;
exception when others then return false;
end $$;
revoke all on function public.astra_storage_object_access(text,text) from public,anon;
grant execute on function public.astra_storage_object_access(text,text) to authenticated;

drop policy if exists "ASTRA storage core upload own chunks" on storage.objects;
create policy "ASTRA storage core upload own chunks" on storage.objects for insert to authenticated
with check(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'write'));
drop policy if exists "ASTRA storage core read own chunks" on storage.objects;
create policy "ASTRA storage core read own chunks" on storage.objects for select to authenticated
using(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'read'));
drop policy if exists "ASTRA storage core delete own chunks" on storage.objects;
create policy "ASTRA storage core delete own chunks" on storage.objects for delete to authenticated
using(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'delete'));
comment on table private.astra_storage_files is 'ASTRA logical file metadata; physical chunk objects use replaceable adapters.';

create or replace function public.astra_storage_release_upload(p_upload_id uuid) returns boolean language plpgsql security definer set search_path=pg_catalog,public,private,auth as $$
declare v_record private.astra_storage_files%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into v_record from private.astra_storage_files where upload_id=p_upload_id and owner_id=auth.uid() for update;
 if not found then return false; end if;
 if exists(select 1 from storage.objects where bucket_id='astra-storage-core' and name like auth.uid()::text || '/' || p_upload_id::text || '/%') then return false; end if;
 delete from private.astra_storage_files where upload_id=p_upload_id and owner_id=auth.uid();
 update private.astra_storage_guard set reserved_bytes=greatest(0,reserved_bytes-v_record.size_bytes),updated_at=now() where singleton; return true;
end $$;

revoke all on function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint) from public,anon;
revoke all on function public.astra_storage_get_upload(uuid) from public,anon;
revoke all on function public.astra_storage_record_chunk(uuid,integer,text) from public,anon;
revoke all on function public.astra_storage_complete_upload(uuid,text) from public,anon;
revoke all on function public.astra_storage_release_upload(uuid) from public,anon;
grant execute on function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint) to authenticated;
grant execute on function public.astra_storage_get_upload(uuid) to authenticated;
grant execute on function public.astra_storage_record_chunk(uuid,integer,text) to authenticated;
grant execute on function public.astra_storage_complete_upload(uuid,text) to authenticated;
grant execute on function public.astra_storage_release_upload(uuid) to authenticated;

create or replace function public.astra_storage_object_access(p_name text,p_mode text)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,private,auth,storage as $$
declare v_parts text[]; v_chunk integer; v_allowed boolean;
begin
 if auth.uid() is null or p_name is null or p_mode not in ('write','read','delete') then return false; end if;
 v_parts:=string_to_array(p_name,'/');
 if cardinality(v_parts)<>3 or v_parts[1]<>auth.uid()::text
   or v_parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   or v_parts[3] !~ '^\d{4}$' then return false; end if;
 v_chunk:=v_parts[3]::integer;
 select exists(select 1 from private.astra_storage_files f
   where f.owner_id=auth.uid() and f.upload_id=v_parts[2]::uuid
   and v_chunk<f.chunk_count and (p_mode<>'write' or f.status='uploading'))
 into v_allowed;
 return v_allowed;
exception when others then return false;
end $$;
revoke all on function public.astra_storage_object_access(text,text) from public,anon;
grant execute on function public.astra_storage_object_access(text,text) to authenticated;

drop policy if exists "ASTRA storage core upload own chunks" on storage.objects;
create policy "ASTRA storage core upload own chunks" on storage.objects for insert to authenticated
with check(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'write'));
drop policy if exists "ASTRA storage core read own chunks" on storage.objects;
create policy "ASTRA storage core read own chunks" on storage.objects for select to authenticated
using(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'read'));
drop policy if exists "ASTRA storage core delete own chunks" on storage.objects;
create policy "ASTRA storage core delete own chunks" on storage.objects for delete to authenticated
using(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'delete'));
comment on table private.astra_storage_files is 'ASTRA logical file metadata; physical chunk objects use replaceable adapters.';
 then return false; end if;
 v_chunk:=v_parts[3]::integer;
 select exists(select 1 from private.astra_storage_files f
   where f.owner_id=auth.uid() and f.upload_id=v_parts[2]::uuid
   and v_chunk<f.chunk_count and (p_mode<>'write' or f.status='uploading'))
 into v_allowed;
 return v_allowed;
exception when others then return false;
end $$;
revoke all on function public.astra_storage_object_access(text,text) from public,anon;
grant execute on function public.astra_storage_object_access(text,text) to authenticated;

drop policy if exists "ASTRA storage core upload own chunks" on storage.objects;
create policy "ASTRA storage core upload own chunks" on storage.objects for insert to authenticated
with check(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'write'));
drop policy if exists "ASTRA storage core read own chunks" on storage.objects;
create policy "ASTRA storage core read own chunks" on storage.objects for select to authenticated
using(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'read'));
drop policy if exists "ASTRA storage core delete own chunks" on storage.objects;
create policy "ASTRA storage core delete own chunks" on storage.objects for delete to authenticated
using(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'delete'));
comment on table private.astra_storage_files is 'ASTRA logical file metadata; physical chunk objects use replaceable adapters.';

create or replace function public.astra_storage_release_upload(p_upload_id uuid) returns boolean language plpgsql security definer set search_path=pg_catalog,public,private,auth as $$
declare v_record private.astra_storage_files%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into v_record from private.astra_storage_files where upload_id=p_upload_id and owner_id=auth.uid() for update;
 if not found then return false; end if;
 if exists(select 1 from storage.objects where bucket_id='astra-storage-core' and name like auth.uid()::text || '/' || p_upload_id::text || '/%') then return false; end if;
 delete from private.astra_storage_files where upload_id=p_upload_id and owner_id=auth.uid();
 update private.astra_storage_guard set reserved_bytes=greatest(0,reserved_bytes-v_record.size_bytes),updated_at=now() where singleton; return true;
end $$;

revoke all on function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint) from public,anon;
revoke all on function public.astra_storage_get_upload(uuid) from public,anon;
revoke all on function public.astra_storage_record_chunk(uuid,integer,text) from public,anon;
revoke all on function public.astra_storage_complete_upload(uuid,text) from public,anon;
revoke all on function public.astra_storage_release_upload(uuid) from public,anon;
grant execute on function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint) to authenticated;
grant execute on function public.astra_storage_get_upload(uuid) to authenticated;
grant execute on function public.astra_storage_record_chunk(uuid,integer,text) to authenticated;
grant execute on function public.astra_storage_complete_upload(uuid,text) to authenticated;
grant execute on function public.astra_storage_release_upload(uuid) to authenticated;

create or replace function public.astra_storage_object_access(p_name text,p_mode text)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,private,auth,storage as $$
declare v_parts text[]; v_chunk integer; v_allowed boolean;
begin
 if auth.uid() is null or p_name is null or p_mode not in ('write','read','delete') then return false; end if;
 v_parts:=string_to_array(p_name,'/');
 if cardinality(v_parts)<>3 or v_parts[1]<>auth.uid()::text
   or v_parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   or v_parts[3] !~ '^\d{4}$' then return false; end if;
 v_chunk:=v_parts[3]::integer;
 select exists(select 1 from private.astra_storage_files f
   where f.owner_id=auth.uid() and f.upload_id=v_parts[2]::uuid
   and v_chunk<f.chunk_count and (p_mode<>'write' or f.status='uploading'))
 into v_allowed;
 return v_allowed;
exception when others then return false;
end $$;
revoke all on function public.astra_storage_object_access(text,text) from public,anon;
grant execute on function public.astra_storage_object_access(text,text) to authenticated;

drop policy if exists "ASTRA storage core upload own chunks" on storage.objects;
create policy "ASTRA storage core upload own chunks" on storage.objects for insert to authenticated
with check(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'write'));
drop policy if exists "ASTRA storage core read own chunks" on storage.objects;
create policy "ASTRA storage core read own chunks" on storage.objects for select to authenticated
using(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'read'));
drop policy if exists "ASTRA storage core delete own chunks" on storage.objects;
create policy "ASTRA storage core delete own chunks" on storage.objects for delete to authenticated
using(bucket_id='astra-storage-core' and public.astra_storage_object_access(name,'delete'));
comment on table private.astra_storage_files is 'ASTRA logical file metadata; physical chunk objects use replaceable adapters.';
