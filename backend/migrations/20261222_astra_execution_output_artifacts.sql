-- Private, owner-scoped output artifacts produced by the isolated execution runner.
-- The runner receives only a one-time signed upload token; it never receives the
-- Supabase service-role key. Downloads are signed by the authenticated Worker.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'astra-execution-outputs',
  'astra-execution-outputs',
  false,
  5242880,
  array['application/zip']::text[]
)
on conflict (id) do update
set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
