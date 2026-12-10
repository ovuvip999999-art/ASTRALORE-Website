#!/usr/bin/env bash
set -euo pipefail

export PGPASSWORD="${PGPASSWORD:-postgres}"
DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-5432}"
DB_USER="${DB_USER:-postgres}"
DB_NAME="${DB_NAME:-postgres}"
MIGRATION="backend/migrations/20261210_astra_large_attachments.sql"

psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean NOT NULL DEFAULT false, file_size_limit bigint, allowed_mime_types text[]);
CREATE TABLE storage.objects (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, bucket_id text NOT NULL, name text NOT NULL, metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $fn$ SELECT string_to_array($1, '/') $fn$;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE public.astra_user_plans (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id),
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'premium'))
);
CREATE TABLE public.astra_conversations (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id)
);
SQL

psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -f "$MIGRATION"
psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -f backend/migrations/20261210_astra_supabase_chunk_storage.sql

psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE
  v record;
  v_count integer;
  v_used bigint;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='private' AND c.relname='astra_attachment_uploads' AND c.relrowsecurity
  ) THEN RAISE EXCEPTION 'Attachment metadata table is missing RLS'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='private' AND c.relname='astra_attachment_storage_guard' AND c.relrowsecurity
  ) THEN RAISE EXCEPTION 'Global storage guard is missing RLS'; END IF;
  SELECT count(*) INTO v_count
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public'
    AND p.proname IN (
      'astra_reserve_attachment_upload',
      'astra_set_attachment_upload_id',
      'astra_get_attachment_upload',
      'astra_complete_attachment_upload',
      'astra_cancel_attachment_upload',
      'astra_cleanup_stale_attachment_uploads',
      'astra_list_conversation_attachments',
      'astra_delete_conversation_attachments'
    )
    AND p.prosecdef AND p.proconfig IS NOT NULL;
  IF v_count <> 8 THEN RAISE EXCEPTION 'Expected eight secured attachment RPCs, found %', v_count; END IF;
END $$;

INSERT INTO auth.users(id) VALUES
 ('10000000-0000-4000-8000-000000000001'),
 ('10000000-0000-4000-8000-000000000002');
INSERT INTO public.astra_conversations(id,user_id) VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002');
INSERT INTO public.astra_user_plans(user_id,plan)
VALUES ('10000000-0000-4000-8000-000000000002','premium');

SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';

DO $$
DECLARE
  v record;
  v_count integer;
  v_used bigint;
BEGIN
  SELECT * INTO v FROM public.astra_reserve_attachment_upload(
    '10000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    'free-max.pdf','application/pdf',70000000
  );
  IF NOT v.allowed OR v.plan <> 'free' OR v.object_key NOT LIKE '10000000-%/20000000-%/30000000-%' THEN
    RAISE EXCEPTION 'Free 70 MB attachment reservation failed';
  END IF;

  SELECT * INTO v FROM public.astra_reserve_attachment_upload(
    '10000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000002',
    'free-over.pdf','application/pdf',70000001
  );
  IF v.allowed THEN RAISE EXCEPTION 'Free attachment over 70 MB was accepted'; END IF;

  IF NOT public.astra_can_write_attachment_chunk(
    '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/30000000-0000-4000-8000-000000000001/part-001',
    '{"size":10485760}'::jsonb
  ) THEN RAISE EXCEPTION 'A correctly-sized reserved chunk was rejected'; END IF;
  IF public.astra_can_write_attachment_chunk(
    '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/30000000-0000-4000-8000-000000000001/part-001',
    '{"size":10485759}'::jsonb
  ) THEN RAISE EXCEPTION 'A wrongly-sized chunk was accepted'; END IF;
  IF public.astra_can_write_attachment_chunk(
    '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/30000000-0000-4000-8000-000000000099/part-001',
    '{"size":10485760}'::jsonb
  ) THEN RAISE EXCEPTION 'An unreserved attachment chunk was accepted'; END IF;

  IF NOT public.astra_set_attachment_upload_id(
    '10000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001','r2-upload-1'
  ) THEN RAISE EXCEPTION 'Multipart upload ID was not saved'; END IF;

  SELECT * INTO v FROM public.astra_get_attachment_upload(
    '10000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001'
  );
  IF v.size_bytes <> 70000000 OR v.status <> 'uploading' OR v.upload_id <> 'r2-upload-1' THEN
    RAISE EXCEPTION 'Attachment metadata retrieval failed';
  END IF;

  IF NOT public.astra_complete_attachment_upload(
    '10000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001'
  ) THEN RAISE EXCEPTION 'Attachment completion failed'; END IF;
  IF public.astra_cancel_attachment_upload(
    '10000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001'
  ) THEN RAISE EXCEPTION 'Completed attachment was incorrectly cancelled'; END IF;

  SELECT * INTO v FROM public.astra_reserve_attachment_upload(
    '10000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000003',
    'stale.pdf','application/pdf',10000000
  );
  UPDATE private.astra_attachment_uploads
  SET created_at = now() - interval '9 days'
  WHERE id='30000000-0000-4000-8000-000000000003';
  v_count := public.astra_cleanup_stale_attachment_uploads('10000000-0000-4000-8000-000000000001');
  IF v_count <> 1 THEN RAISE EXCEPTION 'Stale reservation cleanup failed'; END IF;

  SELECT reserved_bytes INTO v_used
  FROM private.astra_attachment_storage_guard WHERE singleton=true;
  IF v_used <> 70000000 THEN RAISE EXCEPTION 'Storage accounting mismatch: %', v_used; END IF;
  IF (SELECT ceiling_bytes FROM private.astra_attachment_storage_guard WHERE singleton=true) <> 800000000 THEN
    RAISE EXCEPTION 'Supabase free-tier safety ceiling was not applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='astra-attachment-chunks' AND NOT public AND file_size_limit=10485760) THEN
    RAISE EXCEPTION 'Private 10 MiB chunk bucket was not configured';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='astra_list_stale_attachment_uploads') THEN
    RAISE EXCEPTION 'Stale upload cleanup listing RPC is missing';
  END IF;
END $$;

SET request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';

DO $$
DECLARE
  v record;
BEGIN
  SELECT * INTO v FROM public.astra_reserve_attachment_upload(
    '10000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000004',
    'premium-max.pdf','application/pdf',500000000
  );
  IF NOT v.allowed OR v.plan <> 'premium' THEN
    RAISE EXCEPTION 'Premium 500 MB attachment reservation failed';
  END IF;

  SELECT * INTO v FROM public.astra_reserve_attachment_upload(
    '10000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000005',
    'premium-over.pdf','application/pdf',500000001
  );
  IF v.allowed THEN RAISE EXCEPTION 'Premium attachment over 500 MB was accepted'; END IF;

  BEGIN
    PERFORM * FROM public.astra_get_attachment_upload(
      '10000000-0000-4000-8000-000000000001',
      '30000000-0000-4000-8000-000000000001'
    );
    RAISE EXCEPTION 'Cross-account attachment access was not rejected';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'Not authorized' THEN RAISE; END IF;
  END;
END $$;

SELECT 'ASTRA large attachment migration validation passed' AS result;
SQL
