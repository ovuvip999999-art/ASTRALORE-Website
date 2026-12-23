import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../migrations/20261223_astra_community_worker_control_plane.sql", import.meta.url),
  "utf8"
);

test("control-plane data and privileged RPCs stay in the private schema", () => {
  assert.match(migration, /create schema if not exists private/i);
  assert.doesNotMatch(migration, /revoke all on schema private from public, anon, authenticated/i);
  assert.match(migration, /revoke all on table[\s\S]*?astra_community_workers[\s\S]*?astra_community_worker_nonces[\s\S]*?astra_community_inference_jobs[\s\S]*?from public, anon, authenticated, service_role/i);
  assert.doesNotMatch(migration, /revoke all on all tables in schema private/i);
  assert.equal((migration.match(/create or replace function private\.astra_community_/g) || []).length, 11);
  assert.doesNotMatch(migration, /create or replace function public\.astra_community_/i);
  assert.equal((migration.match(/set search_path = ''/g) || []).length, 11);
  assert.match(migration, /grant usage on schema private to service_role/i);
  assert.match(migration, /grant execute on function private\.astra_community_claim_inference\(text,text,integer\) to service_role/i);
  assert.match(migration, /alter table private\.astra_community_workers enable row level security/i);
  assert.match(migration, /alter table private\.astra_community_worker_nonces enable row level security/i);
  assert.match(migration, /alter table private\.astra_community_inference_jobs enable row level security/i);
});

test("worker enrollment is pending by default and approval is explicit", () => {
  assert.match(migration, /state text not null default 'pending'/i);
  assert.match(migration, /where worker_id = p_worker_id and state = 'pending'/i);
  assert.match(migration, /state = 'approved', operator_approved_at = pg_catalog\.clock_timestamp\(\)/i);
  assert.match(migration, /state = 'revoked'/i);
  assert.match(migration, /maxConcurrency/i);
});

test("nonce consumption is atomic and one-time", () => {
  assert.match(migration, /insert into private\.astra_community_worker_nonces[\s\S]*?on conflict \(nonce\) do nothing[\s\S]*?return found/i);
});

test("inference payload uses a strict allowlist and bounded message schema", () => {
  assert.match(migration, /p_payload - array\['messages','generation'\]/i);
  assert.match(migration, /p_payload->'generation' - array\['maxTokens','temperature'\]/i);
  assert.match(migration, /v_message - array\['role','content'\]/i);
  assert.match(migration, /v_message->>'role' not in \('system','user','assistant'\)/i);
  assert.match(migration, /v_total_chars > 64000/i);
  assert.match(migration, /octet_length\(p_payload::text\) > 65536/i);
  assert.doesNotMatch(migration, /p_payload \?\| array\['userId'/i);
});

test("claims use row locking, lease-token fencing and worker concurrency limits", () => {
  assert.match(migration, /for update skip locked/i);
  assert.match(migration, /lease_token = pg_catalog\.gen_random_uuid\(\)/i);
  assert.match(migration, /and lease_token = p_lease_token and lease_expires_at > pg_catalog\.clock_timestamp\(\)/i);
  assert.match(migration, /v_active_leases >= v_max_concurrency/i);
});

test("result retrieval is one-time and cleanup bounds retention", () => {
  assert.match(migration, /select result into v_result[\s\S]*?for update/i);
  assert.match(migration, /set result = null, state = 'expired'/i);
  assert.match(migration, /delete from private\.astra_community_inference_jobs[\s\S]*?expires_at < pg_catalog\.clock_timestamp\(\)/i);
});
