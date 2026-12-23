import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { handleNovaAgentRequest } from "./nova-agent-api.mjs";

const user = { id: "123e4567-e89b-42d3-a456-426614174000" };

test("rejects an empty Nova coding task before touching persistence", async () => {
  const request = new Request("https://worker.test/agent/nova/run", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ task: "   " })
  });
  const response = await handleNovaAgentRequest({ request, env: {}, user, authorization: "Bearer test" });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Describe the coding task/);
});

test("rejects a malformed workspace ID before touching persistence", async () => {
  const request = new Request("https://worker.test/agent/nova/run", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ task: "Fix the app startup bug", workspaceId: "../other-user" })
  });
  const response = await handleNovaAgentRequest({ request, env: {}, user, authorization: "Bearer test" });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Invalid Nova workspace ID/);
});

test("returns null for routes not owned by the Nova API", async () => {
  const request = new Request("https://worker.test/agent/nova/unknown", { method: "GET" });
  assert.equal(await handleNovaAgentRequest({ request, env: {}, user, authorization: "Bearer test" }), null);
});

test("Nova migration enforces owner isolation and bounded workspace snapshots", async () => {
  const sql = await readFile(new URL("./migrations/20261223_astra_nova_workspaces.sql", import.meta.url), "utf8");
  assert.match(sql, /create table if not exists public\.astra_nova_workspaces/i);
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /auth\.uid\(\)\) = user_id/i);
  assert.match(sql, /jsonb_array_length\(files\) <= 5000/i);
  assert.match(sql, /pg_column_size\(files\) <= 2600000/i);
  assert.match(sql, /astra_nova_workspace_checkpoints/i);
  assert.match(sql, /offset 20/i);
  assert.match(sql, /revoke all on table public\.astra_nova_workspaces from anon, authenticated/i);
});
