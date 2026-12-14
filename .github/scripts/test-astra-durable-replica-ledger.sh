#!/usr/bin/env bash
set -euo pipefail
: "${ASTRA_TEST_DATABASE_URL:?ASTRA_TEST_DATABASE_URL is required}"
psql "$ASTRA_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
insert into auth.users(id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') on conflict do nothing;
insert into private.astra_storage_files(
 upload_id,owner_id,file_name,mime_type,size_bytes,chunk_bytes,chunk_count
) values (
 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
 'replica-ledger-test.bin','application/octet-stream',1048576,5242880,1
) on conflict(upload_id) do nothing;
insert into private.astra_storage_files(
 upload_id,owner_id,file_name,mime_type,size_bytes,chunk_bytes,chunk_count
) values (
 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
 'same-provider-test.bin','application/octet-stream',1048576,5242880,1
) on conflict(upload_id) do nothing;

set role service_role;
select private.astra_storage_register_provider_node('r2-primary','cloudflare-r2','cloudflare-account-a',10485760,0,'healthy');
select private.astra_storage_register_provider_node('b2-backup','backblaze-b2','backblaze-account-b',10485760,0,'healthy');
select private.astra_storage_set_provider_enabled('r2-primary',true);
select private.astra_storage_set_provider_enabled('b2-backup',true);
do $ledger$
declare v jsonb; v_manifest text:=repeat('a',64);
begin
 v:=private.astra_storage_reserve_two_replicas(
   'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',1048576
 );
 if coalesce((v->>'reserved')::boolean,false) is not true or jsonb_array_length(v->'nodes')<>2 then
   raise exception 'Two-copy reservation failed: %',v;
 end if;
 if not private.astra_storage_mark_replica_verified('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','r2-primary',v_manifest)
    or not private.astra_storage_mark_replica_verified('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','b2-backup',v_manifest) then
   raise exception 'Could not mark both provider replicas verified';
 end if;
 if not private.astra_storage_two_replicas_verified('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',v_manifest) then
   raise exception 'Ledger rejected matching two-copy manifests';
 end if;
 if private.astra_storage_two_replicas_verified('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',repeat('b',64)) then
   raise exception 'Ledger accepted mismatched replica manifests';
 end if;
 if not private.astra_storage_confirm_replica_deleted('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','r2-primary')
    or not private.astra_storage_confirm_replica_deleted('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','b2-backup') then
   raise exception 'Deletion confirmation did not release reserved capacity';
 end if;
 if (select sum(reserved_bytes) from private.astra_storage_provider_nodes)<>0 then
   raise exception 'Deletion did not release both reservations';
 end if;
end
$ledger$;

select private.astra_storage_set_provider_enabled('b2-backup',false);
select private.astra_storage_register_provider_node('r2-secondary','cloudflare-r2','cloudflare-account-a',10485760,0,'healthy');
select private.astra_storage_set_provider_enabled('r2-secondary',true);
do $independence$
declare v jsonb;
begin
 v:=private.astra_storage_reserve_two_replicas(
   'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',1048576
 );
 if coalesce((v->>'reserved')::boolean,false) then
   raise exception 'Same-provider nodes were accepted as independent copies';
 end if;
end
$independence$;
reset role;
SQL
echo "ASTRA durable two-copy replica ledger tests: PASS"
