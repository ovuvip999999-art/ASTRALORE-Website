import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../migrations/20261223_astra_community_worker_control_plane.sql", import.meta.url),
  "utf8"
);

test("community control-plane tables remain private and service-role only", () => {
  assert.match(migration, /create schema if not exists private/i);
  assert.match(migration, /revoke all on schema private from public, anon, authenticated/i);
  assert.match(migration, /revoke all on all tables in schema private from public, anon, authenticated, service_role/i);
  assert.match(migration, /grant execute on function public\.astra_community_claim_inference\(text,text,integer\) to service_role/i);
  assert.doesNotMatch(migration, /grant\s+(select|insert|update|delete|all).*private\.astra_community_/i);
});

test("worker enrollment is pending by default and approval is explicit", () => {
  assert.match(migration, /state text not null default 'pending'/i);
  assert.match(migration, /where worker_id = p_worker_id and state = 'pending'/i);
  assert.match(migration, /state = 'approved', operator_approved_at = clock_timestamp\(\)/i);
  assert.match(migration, /state = 'revoked'/i);
});

test("nonce consumption is atomic and one-time", () => {
  assert.match(migration, /insert into private\.astra_community_worker_nonces[\s\S]*?on conflict \(nonce\) do nothing[\s\S]*?return found/i);
});

test("inference jobs require consent receipt and reject sensitive payload fields", () => {
  assert.match(migration, /consent_receipt_id text not null/i);
  assert.match(migration, /p_consent_receipt_id text/i);
  assert.match(migration, /p_payload \?\| array\['userId','memory','connectedApps','toolCredentials','tools','authorization'\]/i);
  assert.match(migration, /octet_length\(p_payload::text\) <= 65536/i);
});

test("claims use row locking and lease-token fencing", () => {
  assert.match(migration, /for update skip locked/i);
  assert.match(migration, /lease_token = gen_random_uuid\(\)/i);
  assert.match(migration, /and lease_token = p_lease_token and lease_expires_at > clock_timestamp\(\)/i);
});

test("result retrieval is one-time and cleanup bounds retention", () => {
  assert.match(migration, /select result into v_result[\s\S]*?for update/i);
  assert.match(migration, /set result = null, state = 'expired'/i);
  assert.match(migration, /delete from private\.astra_community_inference_jobs[\s\S]*?expires_at < clock_timestamp\(\)/i);
});
