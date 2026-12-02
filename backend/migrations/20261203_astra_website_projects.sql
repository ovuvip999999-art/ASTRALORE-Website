-- ASTRA multi-project cloud workspace.
-- Apply this migration to the ASTRALORE Supabase project before enabling Cloud Save.
-- All project manifests remain user-owned and are validated again in PostgreSQL.

create table if not exists public.astra_website_projects (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  project_manifest jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint astra_website_projects_manifest_object check (
    jsonb_typeof(project_manifest) = 'object'
    and jsonb_typeof(project_manifest->'files') = 'array'
    and jsonb_array_length(project_manifest->'files') between 1 and 30
    and jsonb_typeof(project_manifest->'entry') = 'string'
    and pg_column_size(project_manifest) <= 650000
  )
);

create index if not exists astra_website_projects_owner_updated_idx
  on public.astra_website_projects (user_id, updated_at desc);

alter table public.astra_website_projects enable row level security;
revoke all on table public.astra_website_projects from anon, authenticated;
grant select, insert, update, delete on table public.astra_website_projects to authenticated;

drop policy if exists "ASTRA users read their own website projects" on public.astra_website_projects;
create policy "ASTRA users read their own website projects"
  on public.astra_website_projects for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "ASTRA users create their own website projects" on public.astra_website_projects;
create policy "ASTRA users create their own website projects"
  on public.astra_website_projects for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "ASTRA users update their own website projects" on public.astra_website_projects;
create policy "ASTRA users update their own website projects"
  on public.astra_website_projects for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "ASTRA users delete their own website projects" on public.astra_website_projects;
create policy "ASTRA users delete their own website projects"
  on public.astra_website_projects for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.validate_astra_website_project()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  item jsonb;
  file_path text;
  file_content text;
  entry_path text;
  extension text;
  segment text;
  seen_paths text[] := array[]::text[];
  total_bytes integer := 0;
  path_parts text[];
begin
  if new.user_id is distinct from (select auth.uid()) then
    raise exception 'Project owner must match the authenticated account';
  end if;

  if jsonb_typeof(new.project_manifest) <> 'object'
     or jsonb_typeof(new.project_manifest->'files') <> 'array'
     or jsonb_array_length(new.project_manifest->'files') < 1
     or jsonb_array_length(new.project_manifest->'files') > 30 then
    raise exception 'Project manifest must contain between 1 and 30 files';
  end if;

  entry_path := new.project_manifest->>'entry';
  if entry_path is null or char_length(entry_path) > 160 then
    raise exception 'Project entry path is invalid';
  end if;

  for item in select value from jsonb_array_elements(new.project_manifest->'files')
  loop
    if jsonb_typeof(item) <> 'object' then
      raise exception 'Each project file must be an object';
    end if;
    file_path := item->>'path';
    file_content := item->>'content';
    if file_path is null or file_content is null or char_length(file_path) > 160 then
      raise exception 'Project file path or content is invalid';
    end if;
    if file_path = '' or left(file_path, 1) = '/' or file_path ~ '^[A-Za-z]:' or position(chr(92) in file_path) > 0 then
      raise exception 'Absolute or malformed project paths are not allowed';
    end if;
    path_parts := string_to_array(file_path, '/');
    foreach segment in array path_parts
    loop
      if segment = '' or segment in ('.', '..') or left(segment, 1) = '.' then
        raise exception 'Hidden or traversing project paths are not allowed';
      end if;
      if lower(segment) in ('.env', '.git', 'node_modules', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock') then
        raise exception 'Forbidden project path';
      end if;
    end loop;

    extension := lower(substring(file_path from '\.[^.]+$'));
    if extension is null or extension not in ('.html', '.css', '.js', '.mjs', '.json', '.md', '.txt', '.svg') then
      raise exception 'Unsupported project file extension';
    end if;
    if lower(file_path) = any(seen_paths) then
      raise exception 'Duplicate project file path';
    end if;
    if octet_length(file_content) > 65536 then
      raise exception 'A project file exceeds 64 KiB';
    end if;
    total_bytes := total_bytes + octet_length(file_content);
    if total_bytes > 524288 then
      raise exception 'Project exceeds 512 KiB';
    end if;
    seen_paths := array_append(seen_paths, lower(file_path));
  end loop;

  if not ('.html' = lower(substring(entry_path from '\.[^.]+$')))
     or not (lower(entry_path) = any(seen_paths)) then
    raise exception 'Project entry must be an included HTML file';
  end if;

  if octet_length(new.project_manifest::text) > 600000 then
    raise exception 'Project manifest is too large';
  end if;
  new.name := left(btrim(new.name), 80);
  if new.name = '' then new.name := 'Untitled website'; end if;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.validate_astra_website_project() from public, anon, authenticated;
drop trigger if exists validate_astra_website_project_before_write on public.astra_website_projects;
create trigger validate_astra_website_project_before_write
  before insert or update on public.astra_website_projects
  for each row execute function public.validate_astra_website_project();
