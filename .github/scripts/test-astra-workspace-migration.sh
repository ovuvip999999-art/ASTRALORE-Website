#!/usr/bin/env bash
set -euo pipefail

export PGPASSWORD="${PGPASSWORD:-postgres}"
DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-5432}"
DB_USER="${DB_USER:-postgres}"
DB_NAME="${DB_NAME:-postgres}"
MIGRATION="backend/migrations/20261210_astra_live_workspace.sql"

psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$$;
CREATE TABLE storage.buckets (
  id text PRIMARY KEY,
  name text NOT NULL,
  public boolean NOT NULL DEFAULT false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
CREATE TABLE storage.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text NOT NULL,
  name text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
CREATE FUNCTION storage.foldername(object_name text) RETURNS text[]
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN array_length(string_to_array(object_name, '/'), 1) > 1
    THEN (string_to_array(object_name, '/'))[1:array_length(string_to_array(object_name, '/'), 1)-1]
    ELSE ARRAY[]::text[]
  END
$$;
GRANT USAGE ON SCHEMA auth, storage TO authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
GRANT EXECUTE ON FUNCTION storage.foldername(text) TO authenticated;
CREATE TABLE public.astra_user_plans (
  user_id uuid PRIMARY KEY,
  plan text NOT NULL DEFAULT 'free',
  updated_at timestamptz NOT NULL DEFAULT now()
);
SQL

psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -f "$MIGRATION"

psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE
  policy_count integer;
  secured_functions integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='astra_live_workspaces' AND c.relrowsecurity
  ) THEN RAISE EXCEPTION 'Workspace manifest table is missing RLS'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='astra_workspace_upload_reservations' AND c.relrowsecurity
  ) THEN RAISE EXCEPTION 'Workspace reservation table is missing RLS'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='storage' AND c.relname='objects' AND c.relrowsecurity
  ) THEN RAISE EXCEPTION 'Storage objects table is missing RLS'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id='astra-live-workspaces' AND public=false AND file_size_limit=5000000
  ) THEN RAISE EXCEPTION 'Private 5 MB Workspace bucket was not configured'; END IF;

  SELECT count(*) INTO policy_count
  FROM pg_policies
  WHERE (schemaname='public' AND tablename IN ('astra_live_workspaces','astra_workspace_upload_reservations'))
     OR (schemaname='storage' AND tablename='objects' AND policyname LIKE 'ASTRA users %workspace%');
  IF policy_count <> 10 THEN
    RAISE EXCEPTION 'Expected 10 Workspace RLS policies, found %', policy_count;
  END IF;

  SELECT count(*) INTO secured_functions
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='private'
    AND p.proname IN (
      'validate_astra_workspace_reservation',
      'validate_astra_workspace_chunk_upload',
      'validate_astra_live_workspace_manifest',
      'consume_astra_workspace_reservation'
    )
    AND p.prosecdef
    AND p.proconfig IS NOT NULL;
  IF secured_functions <> 4 THEN
    RAISE EXCEPTION 'Expected four private trigger functions with fixed search_path, found %', secured_functions;
  END IF;
END $$$;

-- Exercise the Free quota, chunk path, manifest completeness and reservation consumption.
INSERT INTO auth.users(id) VALUES ('10000000-0000-4000-8000-000000000001');
INSERT INTO public.astra_user_plans(user_id, plan)
VALUES ('10000000-0000-4000-8000-000000000001', 'free');
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';

INSERT INTO public.astra_workspace_upload_reservations(user_id, snapshot_id, chunk_count, total_bytes)
VALUES ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 1, 5000000);
INSERT INTO storage.objects(bucket_id, name, metadata)
VALUES (
  'astra-live-workspaces',
  '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/chunk-00000.bin',
  '{"size":"5000000"}'::jsonb
);
INSERT INTO public.astra_live_workspaces(user_id, snapshot_id, chunk_count, total_bytes)
VALUES ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 1, 5000000);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.astra_workspace_upload_reservations
             WHERE user_id='10000000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'Successful save did not consume its reservation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.astra_live_workspaces
                 WHERE user_id='10000000-0000-4000-8000-000000000001' AND total_bytes=5000000) THEN
    RAISE EXCEPTION 'Free workspace manifest was not saved';
  END IF;
END $$$;

DO $$
BEGIN
  BEGIN
    INSERT INTO public.astra_workspace_upload_reservations(user_id, snapshot_id, chunk_count, total_bytes)
    VALUES ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 15, 70000001);
    RAISE EXCEPTION 'Free quota overflow was incorrectly accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'ASTRA workspace quota exceeded%' THEN RAISE; END IF;
  END;
END $$$;

-- Exercise the Premium maximum: 100 chunks and 500,000,000 bytes.
INSERT INTO auth.users(id) VALUES ('10000000-0000-4000-8000-000000000002');
INSERT INTO public.astra_user_plans(user_id, plan)
VALUES ('10000000-0000-4000-8000-000000000002', 'premium');
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';

INSERT INTO public.astra_workspace_upload_reservations(user_id, snapshot_id, chunk_count, total_bytes)
VALUES ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000003', 100, 500000000);
INSERT INTO storage.objects(bucket_id, name, metadata)
SELECT
  'astra-live-workspaces',
  '10000000-0000-4000-8000-000000000002/20000000-0000-4000-8000-000000000003/chunk-' || lpad(n::text, 5, '0') || '.bin',
  '{"size":"5000000"}'::jsonb
FROM generate_series(0, 99) AS n;
INSERT INTO public.astra_live_workspaces(user_id, snapshot_id, chunk_count, total_bytes)
VALUES ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000003', 100, 500000000);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.astra_live_workspaces
                 WHERE user_id='10000000-0000-4000-8000-000000000002'
                   AND chunk_count=100 AND total_bytes=500000000) THEN
    RAISE EXCEPTION 'Premium maximum workspace quota failed';
  END IF;
END $$$;

-- Verify cross-account isolation while running as an ordinary authenticated user.
SET ROLE authenticated;
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.astra_live_workspaces
    WHERE user_id='10000000-0000-4000-8000-000000000001'
  ) THEN RAISE EXCEPTION 'Account B can read account A workspace manifest'; END IF;

  IF EXISTS (
    SELECT 1 FROM storage.objects
    WHERE bucket_id='astra-live-workspaces'
      AND name LIKE '10000000-0000-4000-8000-000000000001/%'
  ) THEN RAISE EXCEPTION 'Account B can read account A workspace chunks'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.astra_live_workspaces
    WHERE user_id='10000000-0000-4000-8000-000000000002'
  ) THEN RAISE EXCEPTION 'Account B cannot read its own workspace manifest'; END IF;

  DELETE FROM storage.objects
  WHERE bucket_id='astra-live-workspaces'
    AND name LIKE '10000000-0000-4000-8000-000000000001/%';

  BEGIN
    INSERT INTO public.astra_live_workspaces(user_id, snapshot_id, chunk_count, total_bytes)
    VALUES ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000099', 1, 1);
    RAISE EXCEPTION 'Account B could write account A workspace manifest';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Account B could write account A workspace manifest' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.objects
    WHERE bucket_id='astra-live-workspaces'
      AND name='10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/chunk-00000.bin'
  ) THEN RAISE EXCEPTION 'Account B was able to delete account A workspace chunks'; END IF;
END $$;

SELECT 'ASTRA Workspace migration validation passed' AS result;
SQL
