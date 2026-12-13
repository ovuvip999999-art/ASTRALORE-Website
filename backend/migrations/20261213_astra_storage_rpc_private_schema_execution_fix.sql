-- Allow authenticated callers to use the public RPCs as narrow entry points
-- into ASTRA's revoked private schema. All wrappers use a fixed search_path.
alter function public.astra_storage_complete_upload(uuid,text) security definer;
alter function public.astra_storage_complete_upload(uuid,text) set search_path = pg_catalog, private, auth;
alter function public.astra_storage_get_capacity() security definer;
alter function public.astra_storage_get_capacity() set search_path = pg_catalog, private, auth;
alter function public.astra_storage_get_upload(uuid) security definer;
alter function public.astra_storage_get_upload(uuid) set search_path = pg_catalog, private, auth;
alter function public.astra_storage_get_usage() security definer;
alter function public.astra_storage_get_usage() set search_path = pg_catalog, private, auth;
alter function public.astra_storage_list_files() security definer;
alter function public.astra_storage_list_files() set search_path = pg_catalog, private, auth;
alter function public.astra_storage_record_chunk(uuid,integer,text) security definer;
alter function public.astra_storage_record_chunk(uuid,integer,text) set search_path = pg_catalog, private, auth;
alter function public.astra_storage_release_upload(uuid) security definer;
alter function public.astra_storage_release_upload(uuid) set search_path = pg_catalog, private, auth;
alter function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint,bigint) security definer;
alter function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint,bigint) set search_path = pg_catalog, private, auth;

revoke all on function public.astra_storage_complete_upload(uuid,text) from public, anon;
revoke all on function public.astra_storage_get_capacity() from public, anon;
revoke all on function public.astra_storage_get_upload(uuid) from public, anon;
revoke all on function public.astra_storage_get_usage() from public, anon;
revoke all on function public.astra_storage_list_files() from public, anon;
revoke all on function public.astra_storage_record_chunk(uuid,integer,text) from public, anon;
revoke all on function public.astra_storage_release_upload(uuid) from public, anon;
revoke all on function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint,bigint) from public, anon;

grant execute on function public.astra_storage_complete_upload(uuid,text) to authenticated;
grant execute on function public.astra_storage_get_capacity() to authenticated;
grant execute on function public.astra_storage_get_upload(uuid) to authenticated;
grant execute on function public.astra_storage_get_usage() to authenticated;
grant execute on function public.astra_storage_list_files() to authenticated;
grant execute on function public.astra_storage_record_chunk(uuid,integer,text) to authenticated;
grant execute on function public.astra_storage_release_upload(uuid) to authenticated;
grant execute on function public.astra_storage_reserve_upload(uuid,text,text,bigint,integer,bigint,bigint) to authenticated;
