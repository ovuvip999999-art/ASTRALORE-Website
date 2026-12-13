#!/usr/bin/env bash
set -euo pipefail

export PGPASSWORD="${PGPASSWORD:-postgres}"
DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-5432}"
DB_USER="${DB_USER:-postgres}"
DB_NAME="${DB_NAME:-postgres}"
MIGRATION="backend/migrations/20261210_astra_storage_engine_core.sql"

psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE storage.buckets (
  id text PRIMARY KEY,
  name text NOT NULL,
  public boolean NOT NULL DEFAULT false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
CREATE TABLE storage.objects (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bucket_id text NOT NULL,
  name text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE storage.objects_id_seq TO authenticated;
GRANT USAGE ON SCHEMA auth, storage TO authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
CREATE TABLE public.astra_user_plans (
  user_id uuid PRIMARY KEY,
  plan text NOT NULL DEFAULT 'free',
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO auth.users(id) VALUES
  ('10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002');
INSERT INTO public.astra_user_plans(user_id, plan) VALUES
  ('10000000-0000-4000-8000-000000000001', 'free'),
  ('10000000-0000-4000-8000-000000000002', 'premium');
SQL

psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -f "$MIGRATION"

psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE policy_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='private' AND c.relname='astra_storage_files' AND c.relrowsecurity
  ) THEN RAISE EXCEPTION 'Private ASTRA storage metadata is missing RLS'; END IF;

  IF has_table_privilege('authenticated','private.astra_storage_files','SELECT')
     OR has_schema_privilege('authenticated','private','USAGE') THEN
    RAISE EXCEPTION 'Authenticated clients can directly access private storage metadata';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id='astra-storage-core' AND public=false AND file_size_limit=5242880
  ) THEN RAISE EXCEPTION 'Private 5 MiB storage bucket was not configured'; END IF;

  SELECT count(*) INTO policy_count
  FROM pg_policies
  WHERE schemaname='storage' AND tablename='objects'
    AND policyname LIKE 'ASTRA storage core %';
  IF policy_count <> 3 THEN
    RAISE EXCEPTION 'Expected three ASTRA storage object policies, found %', policy_count;
  END IF;
END $$;

-- Free account: exact 70 MB is allowed; one byte above is denied.
SET ROLE authenticated;
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
DO $$
DECLARE result jsonb; chunk_index integer;
BEGIN
  result := public.astra_storage_reserve_upload(
    '20000000-0000-4000-8000-000000000001',
    'free-limit.bin','application/octet-stream',70000000,5242880,800000000
  );
  IF coalesce((result->>'allowed')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Free 70 MB boundary was rejected';
  END IF;

  IF public.astra_storage_get_upload('20000000-0000-4000-8000-000000000001') IS NULL THEN
    RAISE EXCEPTION 'Free account cannot read its own upload metadata';
  END IF;

  IF NOT public.astra_storage_object_access(
    '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/0000','write'
  ) THEN RAISE EXCEPTION 'Owner cannot write its reserved chunk'; END IF;

  INSERT INTO storage.objects(bucket_id,name,metadata)
  VALUES (
    'astra-storage-core',
    '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/0000',
    '{"size":"5242880"}'::jsonb
  );

  FOR chunk_index IN 0..13 LOOP
    IF NOT public.astra_storage_record_chunk(
      '20000000-0000-4000-8000-000000000001',chunk_index,repeat('a',64)
    ) THEN RAISE EXCEPTION 'Could not record a valid test chunk hash'; END IF;
  END LOOP;
  IF public.astra_storage_complete_upload(
    '20000000-0000-4000-8000-000000000001',repeat('b',64)
  ) THEN RAISE EXCEPTION 'Storage upload completed while 13 chunk objects were missing'; END IF;
  IF public.astra_storage_object_access(
    '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/0014','write'
  ) THEN RAISE EXCEPTION 'Storage policy allowed an out-of-range chunk index'; END IF;

  BEGIN
    PERFORM public.astra_storage_reserve_upload(
      '20000000-0000-4000-8000-000000000002',
      'free-over.bin','application/octet-stream',70000001,5242880,800000000
    );
    RAISE EXCEPTION 'Free account accepted a file above 70 MB';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Free account accepted a file above 70 MB' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE 'ASTRA plan file limit exceeded%' THEN RAISE; END IF;
  END;
END $$;

-- Account B cannot read, overwrite or delete Account A's objects or metadata.
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';
DO $$
BEGIN
  IF public.astra_storage_get_upload('20000000-0000-4000-8000-000000000001') IS NOT NULL THEN
    RAISE EXCEPTION 'Account B can read Account A upload metadata';
  END IF;
  IF public.astra_storage_object_access(
    '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/0000','read'
  ) THEN RAISE EXCEPTION 'Account B can read Account A chunk'; END IF;
  IF EXISTS (
    SELECT 1 FROM storage.objects
    WHERE bucket_id='astra-storage-core'
      AND name LIKE '10000000-0000-4000-8000-000000000001/%'
  ) THEN RAISE EXCEPTION 'Account B can select Account A chunk'; END IF;
  DELETE FROM storage.objects
  WHERE bucket_id='astra-storage-core'
    AND name LIKE '10000000-0000-4000-8000-000000000001/%';
END $$;
RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.objects
    WHERE bucket_id='astra-storage-core'
      AND name='10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/0000'
  ) THEN RAISE EXCEPTION 'Account B deleted Account A chunk'; END IF;
END $$;

-- Premium account: exact 500 MB is allowed; one byte above is denied.
SET ROLE authenticated;
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';
DO $$
DECLARE result jsonb;
BEGIN
  result := public.astra_storage_reserve_upload(
    '20000000-0000-4000-8000-000000000003',
    'premium-limit.bin','application/octet-stream',500000000,5242880,800000000
  );
  IF coalesce((result->>'allowed')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Premium 500 MB boundary was rejected';
  END IF;

  BEGIN
    PERFORM public.astra_storage_reserve_upload(
      '20000000-0000-4000-8000-000000000004',
      'premium-over.bin','application/octet-stream',500000001,5242880,800000000
    );
    RAISE EXCEPTION 'Premium account accepted a file above 500 MB';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Premium account accepted a file above 500 MB' THEN RAISE; END IF;
  END;

  IF NOT public.astra_storage_release_upload('20000000-0000-4000-8000-000000000003') THEN
    RAISE EXCEPTION 'Premium test reservation was not released';
  END IF;
END $$;
RESET ROLE;

-- Account A can remove its own object and release its own reservation.
SET ROLE authenticated;
SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
DELETE FROM storage.objects
WHERE bucket_id='astra-storage-core'
  AND name='10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/0000';
DO $$
BEGIN
  IF NOT public.astra_storage_release_upload('20000000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'Free account could not release its own reservation';
  END IF;
END $$;
RESET ROLE;

SELECT 'ASTRA Storage migration validation passed' AS result;
SQL
