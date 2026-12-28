import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../migrations/20261228_nadi_worker_security_hardening.sql", import.meta.url),
  "utf8"
);

test("benchmark records are private and require passing, fresh controller measurements", () => {
  assert.match(migration, /create table if not exists private\.astra_community_worker_benchmarks/i);
  assert.match(migration, /alter table private\.astra_community_worker_benchmarks enable row level security/i);
  assert.match(migration, /p_success_rate < 0\.99/i);
  assert.match(migration, /p_p10_effective_output_tokens_per_second < 10/i);
  assert.match(migration, /p_measured_at < v_now - interval '24 hours'/i);
  assert.match(migration, /grant execute on function private\.astra_community_record_worker_benchmark[\s\S]*?to service_role/i);
});

test("queue claims require a fresh benchmark for the exact model revision", () => {
  assert.match(migration, /b\.success_rate >= 0\.99/i);
  assert.match(migration, /b\.p10_effective_output_tokens_per_second >= 10/i);
  assert.match(migration, /j\.model_revision = v_benchmark_revision/i);
  assert.match(migration, /least\(v_max_concurrency, v_benchmark_concurrency\)/i);
});

test("community payloads exclude system/developer and tool roles", () => {
  assert.match(migration, /v_message->>'role' not in \('user','assistant'\)/i);
  assert.doesNotMatch(migration, /v_message->>'role' not in \([^)]*system/i);
});

test("failed and expired leases are bounded to three attempts", () => {
  assert.match(migration, /attempts between 0 and 3/i);
  assert.match(migration, /j\.attempts < 3/i);
  assert.match(migration, /attempts = j\.attempts \+ 1/i);
  assert.match(migration, /when attempts >= 3 then 'failed' else 'queued' end/i);
});
