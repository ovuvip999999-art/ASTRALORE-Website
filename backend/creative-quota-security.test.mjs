import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("./worker.js", import.meta.url), "utf8");
const migration = await readFile(
  new URL("./migrations/0026_astra_server_only_creative_release.sql", import.meta.url),
  "utf8"
);

test("creative reservation refunds use only the server-side Supabase credential", () => {
  assert.match(worker, /const serviceRoleKey = env\.SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(worker, /"Authorization": "Bearer " \+ serviceRoleKey/);
  assert.doesNotMatch(worker, /releaseCreativeUsage\(env, authorization/);
  assert.doesNotMatch(worker, /async function releaseCreativeUsage\(env, authorization/);
});

test("creative refund RPC is executable only by service_role", () => {
  assert.match(migration, /revoke all on function public\.astra_release_creative_usage\(uuid, text\)\s+from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.astra_release_creative_usage\(uuid, text\)\s+to service_role/i);
  assert.doesNotMatch(migration, /auth\.uid\(\)/i);
});

test("first-image pilot migration drops the prior OUT-parameter shape before recreating it", async () => {
  const quotaMigration = await readFile(
    new URL("./migrations/0022_astra_first_image_pilot_limit.sql", import.meta.url),
    "utf8"
  );
  const dropAt = quotaMigration.indexOf("drop function if exists public.astra_reserve_creative_usage(uuid, text)");
  const createAt = quotaMigration.indexOf("create or replace function public.astra_reserve_creative_usage(");
  assert.ok(dropAt >= 0 && createAt > dropAt);
});
