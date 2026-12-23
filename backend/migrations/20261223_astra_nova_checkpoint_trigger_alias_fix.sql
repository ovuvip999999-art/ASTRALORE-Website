-- Repair Nova checkpoint retention trigger on databases where the initial
-- workspace migration has already been applied.
create or replace function private.trim_astra_nova_workspace_checkpoints()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  delete from public.astra_nova_workspace_checkpoints as checkpoint_row
  where checkpoint_row.id in (
    select candidate.id
    from public.astra_nova_workspace_checkpoints as candidate
    where candidate.user_id = new.user_id
      and candidate.workspace_id = new.workspace_id
    order by candidate.created_at desc, candidate.id desc
    offset 20
  );
  return new;
end;
$$;

revoke all on function private.trim_astra_nova_workspace_checkpoints() from public, anon, authenticated;
