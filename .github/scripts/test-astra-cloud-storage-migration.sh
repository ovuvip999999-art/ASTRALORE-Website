#!/usr/bin/env bash
set -euo pipefail
: "${ASTRA_TEST_DATABASE_URL:?ASTRA_TEST_DATABASE_URL is required}"
psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
do $roles$
begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end
$roles$;
create schema auth;
create schema private;
create schema storage;
create table auth.users(id uuid primary key);
create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create table public.astra_user_plans(user_id uuid primary key, plan text not null);
create table public.astra_conversations(id uuid primary key, user_id uuid not null);
create table private.astra_attachment_storage_guard(
  singleton boolean primary key default true,
  reserved_bytes bigint not null default 0,
  ceiling_bytes bigint not null default 800000000,
  updated_at timestamptz not null default now()
);
insert into private.astra_attachment_storage_guard(singleton) values(true);
create table private.astra_attachment_uploads(
  id uuid primary key,user_id uuid not null,conversation_id uuid not null,
  object_key text not null,file_name text not null,mime_type text not null,size_bytes bigint not null
);
create table storage.buckets(
  id text primary key,name text not null,public boolean not null default false,
  file_size_limit bigint,allowed_mime_types text[]
);
create table storage.objects(
  id uuid primary key default gen_random_uuid(),bucket_id text not null,name text not null,
  metadata jsonb not null default '{}'::jsonb
);
alter table storage.objects enable row level security;
create policy "ASTRA generated assets remain server private" on storage.objects
  for all to anon,authenticated
  using(bucket_id <> 'astra-generated-private')
  with check(bucket_id <> 'astra-generated-private');

\i backend/migrations/20261213_astra_cloud_storage_provider.sql
\i backend/migrations/20261213_astra_cloud_storage_upload_verification.sql
\i backend/migrations/20261213_astra_storage_rpc_private_schema_execution_fix.sql
\i backend/migrations/20261213_astra_cloud_list_incomplete_uploads.sql
\i backend/migrations/20261213_astra_durable_replica_ledger.sql

do $$
begin
  if to_regclass('private.astra_storage_files') is null then raise exception 'Cloud metadata table missing'; end if;
  if to_regclass('private.astra_storage_file_replicas') is null then raise exception 'Durable replica ledger missing'; end if;
  if not exists(select 1 from storage.buckets where id='astra-storage-core' and public=false and file_size_limit=5242880) then
    raise exception 'Private 5 MiB chunk bucket missing';
  end if;
  if exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='ASTRA generated assets remain server private') then
    raise exception 'Over-broad permissive Storage policy still exists';
  end if;
  if not exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='ASTRA storage core read own chunks') then
    raise exception 'Owner-scoped read policy missing';
  end if;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname like 'astra_storage_%' and p.prosecdef) <> 8 then
    raise exception 'All eight public storage RPCs must execute as their trusted owner';
  end if;
  if has_function_privilege('anon','public.astra_storage_get_usage()','EXECUTE') then
    raise exception 'Anonymous role must not execute storage usage RPC';
  end if;
  if not has_function_privilege('authenticated','public.astra_storage_get_usage()','EXECUTE') then
    raise exception 'Authenticated role must execute storage usage RPC';
  end if;
end
$$;

insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222');
insert into public.astra_user_plans(user_id,plan) values
 ('11111111-1111-4111-8111-111111111111','free'),
 ('22222222-2222-4222-8222-222222222222','free');
insert into public.astra_conversations(id,user_id) values
 ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111');

insert into private.astra_storage_files(upload_id,owner_id,file_name,mime_type,size_bytes,chunk_bytes,chunk_count)
values ('88888888-8888-4888-8888-888888888888','11111111-1111-4111-8111-111111111111',
        'pending.bin','application/octet-stream',5,5242880,1);
insert into private.astra_storage_files(
  upload_id,owner_id,file_name,mime_type,size_bytes,chunk_bytes,chunk_count,status,manifest_sha256,completed_at
) values (
  '99999999-9999-4999-8999-999999999999','11111111-1111-4111-8111-111111111111',
  'stored.bin','application/octet-stream',5,5242880,1,'complete',
  repeat('a',64),clock_timestamp()
);
begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $astra$
declare v_files jsonb;
begin
  if not private.astra_storage_object_access(
    '11111111-1111-4111-8111-111111111111/88888888-8888-4888-8888-888888888888/0000','read'
  ) then raise exception 'Owner cannot verify an in-progress chunk'; end if;
  v_files := private.astra_storage_list_files();
  if jsonb_array_length(v_files) <> 2
     or not (v_files @> '[{"uploadId":"88888888-8888-4888-8888-888888888888","status":"uploading"}]'::jsonb)
     or not (v_files @> '[{"uploadId":"99999999-9999-4999-8999-999999999999","status":"complete"}]'::jsonb) then
    raise exception 'Owner file list must include both complete and incomplete uploads: %',v_files;
  end if;
  perform set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
  if private.astra_storage_object_access(
    '11111111-1111-4111-8111-111111111111/88888888-8888-4888-8888-888888888888/0000','read'
  ) then raise exception 'Other account can read another owner chunk'; end if;
  if jsonb_array_length(private.astra_storage_list_files()) <> 0 then
    raise exception 'Other account can see another owner file listing'; end if;
end
$astra$;
rollback;

insert into private.astra_attachment_uploads(id,user_id,conversation_id,object_key,file_name,mime_type,size_bytes)
values ('44444444-4444-4444-8444-444444444444','11111111-1111-4111-8111-111111111111',
        '33333333-3333-4333-8333-333333333333','owner/conversation/attachment','large.bin',
        'application/octet-stream',990000000);

begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$
declare v_result jsonb; v_attachment record;
begin
  v_result := public.astra_storage_reserve_upload(
    '55555555-5555-4555-8555-555555555555','cloud.bin','application/octet-stream',
    20000000,5242880,800000000,1000000000
  );
  if coalesce((v_result->>'allowed')::boolean,true) or v_result->>'error' <> 'ACCOUNT_STORAGE_QUOTA' then
    raise exception 'Cloud file reservation did not enforce the shared account quota: %',v_result;
  end if;
  select * into v_attachment from public.astra_reserve_attachment_upload(
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333',
    '66666666-6666-4666-8666-666666666666',
    'attachment.bin','application/octet-stream',20000000
  );
  if v_attachment.allowed or v_attachment.error not like '%account storage quota%' then
    raise exception 'Attachment reservation did not share the account quota: %',row_to_json(v_attachment);
  end if;
end
$$;
rollback;

begin;
update private.astra_attachment_storage_guard set reserved_bytes=790000000 where singleton=true;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$
declare v_result jsonb;
begin
  v_result := public.astra_storage_reserve_upload(
    '77777777-7777-4777-8777-777777777777','capacity.bin','application/octet-stream',
    20000000,5242880,800000000,1000000000
  );
  if coalesce((v_result->>'allowed')::boolean,true) or v_result->>'error' <> 'SHARED_STORAGE_CAPACITY' then
    raise exception 'Shared physical capacity ceiling was not enforced: %',v_result;
  end if;
end
$$;
rollback;
SQL
echo "ASTRA Cloud Supabase storage migration: PASS"
