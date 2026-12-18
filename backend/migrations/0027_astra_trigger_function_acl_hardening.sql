-- Restrict ASTRA trigger-only SECURITY DEFINER functions to their database owner.
-- PostgreSQL triggers/event triggers invoke these functions through their bindings;
-- API roles must not be able to call them as PostgREST RPCs.
revoke all on function public.astra_sync_gpu_reservation_from_job()
  from public, anon, authenticated, service_role;

-- Preserve the ensure_rls event trigger while removing direct API execution.
revoke all on function public.rls_auto_enable()
  from public, anon, authenticated, service_role;
