-- Permit an authenticated owner to verify their own chunks while an upload is in progress.
-- Objects remain private and the owner/path/upload-state checks are unchanged.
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
           (p_mode='read' and f.status in ('uploading','complete')) or p_mode='delete'))
    into v_allowed;
  return v_allowed;
exception when others then return false;
end
$$;

comment on function private.astra_storage_object_access(text,text) is
 'Owner-scoped Storage object access. Owners may read their own chunks during upload for resume/integrity verification and after completion for downloads.';
