-- Show each owner's in-progress uploads in the Cloud file manager.
-- This allows the owner to resume or explicitly delete incomplete reservations;
-- no files are automatically removed.
create or replace function private.astra_storage_list_files()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, private, auth
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'uploadId', f.upload_id,
      'fileName', f.file_name,
      'mimeType', f.mime_type,
      'sizeBytes', f.size_bytes,
      'status', f.status,
      'createdAt', f.created_at,
      'completedAt', f.completed_at
    ) order by f.created_at desc)
    from private.astra_storage_files f
    where f.owner_id = auth.uid()
      and f.status in ('complete', 'uploading')
  ), '[]'::jsonb);
end;
$$;

revoke all on function private.astra_storage_list_files() from public, anon;
grant execute on function private.astra_storage_list_files() to authenticated;
