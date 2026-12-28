import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../migrations/20261228_astra_community_consent_receipts.sql", import.meta.url),
  "utf8"
);

const purposeMigration = await readFile(
  new URL("../migrations/20261228_astra_community_consent_purpose_separation.sql", import.meta.url),
  "utf8"
);
const revokeHardeningMigration = await readFile(
  new URL("../migrations/20261228_astra_community_consent_revoke_hardening.sql", import.meta.url),
  "utf8"
);

test("preview receipts have a distinct purpose and the preview issuer cannot create inference receipts", () => {
  assert.ok(purposeMigration.includes("community-consent-preview"));
  assert.ok(purposeMigration.includes("p_purpose is distinct from 'community-consent-preview'"));
  assert.ok(purposeMigration.includes("drop function if exists public.astra_community_issue_consent"));
  assert.ok(migration.includes("purpose = 'community-inference'"));
});

test("consent receipt data stays in a private schema with no direct role grants", () => {
  assert.match(migration, /create schema if not exists private/i);
  assert.match(migration, /create table if not exists private\.astra_community_consent_receipts/i);
  assert.match(migration, /alter table private\.astra_community_consent_receipts enable row level security/i);
  assert.match(migration, /revoke all on table private\.astra_community_consent_receipts[\s\S]*?from public, anon, authenticated, service_role/i);
  assert.match(migration, /grant usage on schema private to service_role/i);
  assert.doesNotMatch(migration, /grant .* on table private\.astra_community_consent_receipts/i);
});

test("receipt schema stores hashes and binding metadata, not prompt or context plaintext", () => {
  const tableDefinition = migration.match(/create table if not exists private\.astra_community_consent_receipts \(([\s\S]*?)\n\);/i)?.[1] || "";
  assert.match(tableDefinition, /payload_sha256 text not null/i);
  assert.match(tableDefinition, /context_sha256 text not null/i);
  assert.match(tableDefinition, /binding_sha256 text not null/i);
  assert.match(tableDefinition, /user_id uuid not null/i);
  assert.match(tableDefinition, /session_id uuid not null/i);
  assert.match(tableDefinition, /destination_worker_id text not null/i);
  assert.doesNotMatch(tableDefinition, /prompt|messages|selected_context|content text|payload jsonb/i);
  assert.match(tableDefinition, /expires_at timestamptz not null/i);
  assert.match(tableDefinition, /revoked_at timestamptz/i);
  assert.match(tableDefinition, /consumed_at timestamptz/i);
});

test("only service_role can execute the three public RPC entry points", () => {
  assert.equal((migration.match(/create or replace function public\.astra_community_/g) || []).length, 3);
  assert.equal((migration.match(/set search_path = ''/g) || []).length, 3);
  for (const name of ["issue_consent", "consume_consent", "revoke_consent"]) {
    assert.match(migration, new RegExp("revoke all on function public\\.astra_community_" + name + "[\\s\\S]*?from public, anon, authenticated", "i"));
    assert.match(migration, new RegExp("grant execute on function public\\.astra_community_" + name, "i"));
  }
  assert.doesNotMatch(migration, /grant execute on function public\.astra_community_[^(]+\([^;]+\) to authenticated/i);
});

test("consumption is atomic and bound to user, session, purpose, destination, model and exact digests", () => {
  const consumeFunction = migration.match(/create or replace function public\.astra_community_consume_consent\(([\s\S]*?)\n\$\$;/i)?.[0] || "";
  for (const field of [
    "user_id = p_user_id",
    "session_id = p_session_id",
    "purpose = 'community-inference'",
    "conversation_id = p_conversation_id",
    "destination_worker_id = p_destination_worker_id",
    "model_id = p_model_id",
    "model_revision = pg_catalog.lower(p_model_revision)",
    "payload_sha256 = p_payload_sha256",
    "context_sha256 = p_context_sha256",
    "binding_sha256 = p_binding_sha256",
    "revoked_at is null",
    "consumed_at is null",
    "expires_at > pg_catalog.clock_timestamp()"
  ]) assert.ok(consumeFunction.includes(field), "missing atomic binding: " + field);
  assert.match(consumeFunction, /update private\.astra_community_consent_receipts[\s\S]*?return found/i);
});

test("receipt lifetime is bounded and consumption is single-use", () => {
  assert.match(migration, /expires_at <= created_at \+ interval '10 minutes'/i);
  assert.match(migration, /consumed_request_id text unique/i);
  assert.match(migration, /consumed_at is null/i);
  assert.match(migration, /and consumed_request_id is null/i);
  assert.match(migration, /set consumed_at = pg_catalog\.clock_timestamp\(\),/i);
});


test("preview revocation is limited to the authenticated owner/session and active unused receipts", () => {
  for (const condition of [
    "user_id = p_user_id",
    "session_id = p_session_id",
    "purpose = 'community-consent-preview'",
    "created_at <= pg_catalog.clock_timestamp()",
    "expires_at > pg_catalog.clock_timestamp()",
    "revoked_at is null",
    "consumed_at is null",
    "consumed_request_id is null"
  ]) assert.ok(revokeHardeningMigration.includes(condition), "missing revocation guard: " + condition);
  assert.match(revokeHardeningMigration, /set search_path = ''/i);
  assert.match(revokeHardeningMigration, /revoke all on function public\.astra_community_revoke_consent[\s\S]*?from public, anon, authenticated/i);
  assert.match(revokeHardeningMigration, /grant execute on function public\.astra_community_revoke_consent[\s\S]*?to service_role/i);
});
