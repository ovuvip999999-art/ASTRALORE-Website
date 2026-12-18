import test from "node:test";
import assert from "node:assert/strict";
import { createAgentConnectionRegistry } from "./agent-connection-registry.mjs";

test("dispatches start, status and disconnect through provider-neutral handlers", async () => {
  const registry = createAgentConnectionRegistry();
  const calls = [];
  const response = name => () => { calls.push(name); return new Response(JSON.stringify({ ok: true })); };
  registry.register({ id: "google", name: "Google", description: "Mail and calendar", authType: "oauth2", category: "productivity",
    authorizationOrigins: ["https://accounts.google.com"],\n    handlers: { start: response("start"), status: response("status"), disconnect: response("disconnect") } });
  for (const operation of ["start", "status", "disconnect"]) {
    const result = await registry.run("google", operation, {});
    assert.equal(result.ok, true);
    assert.equal(result.response.status, 200);
  }
  assert.deepEqual(calls, ["start", "status", "disconnect"]);
  assert.equal(registry.describe()[0].connectionSupported, true);\n  assert.deepEqual(registry.describe()[0].authorizationOrigins, ["https://accounts.google.com"]);
});

test("does not claim connection support when an operation is missing", async () => {
  const registry = createAgentConnectionRegistry();
  registry.register({ id: "local_tool", name: "Local tool", description: "No account required", authType: "none", category: "other",
    handlers: { status: () => new Response("{}") } });
  assert.equal(registry.describe()[0].connectionSupported, false);
  assert.equal((await registry.run("local_tool", "start", {})).status, 501);
});

test("rejects invalid providers and never exposes handler functions", () => {
  const registry = createAgentConnectionRegistry();
  assert.throws(() => registry.register({ id: "Bad ID", name: "Bad", description: "", authType: "oauth2", category: "other", handlers: {} }));
  registry.register({ id: "notion", name: "Notion", description: "Docs", authType: "oauth2", category: "productivity", handlers: {} });
  assert.equal(JSON.stringify(registry.describe()).includes("\"handlers\":"), false);
  assert.equal(registry.describe()[0].connectionSupported, false);
});
