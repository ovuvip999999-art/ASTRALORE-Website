import test from "node:test";
import assert from "node:assert/strict";
import { createStaticProjectArtifact } from "./universal-static-project-service.mjs";

function registry() {
  return {
    describe: () => [{ id: "web_search", name: "Web search", description: "Read-only search", sideEffect: false, permissions: ["network.read"] }],
    validate: (id, input) => id === "web_search" && typeof input.query === "string" ? { ok: true, input } : { ok: false },
    async execute(id, input, context) {
      assert.equal(context.approved, false);
      return { ok: true, output: { results: [{ title: "Reference" }] } };
    }
  };
}

test("creates a statically validated project artifact through the universal pipeline", async () => {
  let discovered = [];
  const result = await createStaticProjectArtifact({
    request: "Create a small static website",
    registry: registry(),
    permissionsForTool: () => ["network.read"],
    generatePlan: async ({ tools }) => {
      discovered = tools;
      return JSON.stringify({ steps: [
        { kind: "tool", toolId: "web_search", input: { query: "static website accessibility" } },
        { kind: "write_files", files: [
          { path: "index.html", content: '<!doctype html><html><head><link href="styles.css"></head><body><h1>Welcome</h1></body></html>' },
          { path: "styles.css", content: "body { font-family: sans-serif; }" }
        ] },
        { kind: "build" },
        { kind: "test" }
      ] });
    }
  });
  assert.deepEqual(discovered.map(tool => tool.id), ["web_search"]);
  assert.equal(result.ok, true);
  assert.equal(result.execution, "not-executed");
  assert.equal(result.artifact.entry, "index.html");
  assert.equal(result.artifact.files.length, 2);
  assert.equal(result.verification.artifactReady, true);
});

test("does not expose side-effecting or ungranted tools to the planner", async () => {
  const toolRegistry = {
    describe: () => [
      { id: "safe_read", name: "Read", description: "Read only", sideEffect: false, permissions: ["network.read"] },
      { id: "write_action", name: "Write", description: "Side effect", sideEffect: true, permissions: ["account.write"] }
    ],
    validate: () => ({ ok: false }),
    execute: async () => ({ ok: false })
  };
  let offered = null;
  const result = await createStaticProjectArtifact({
    request: "Create a page",
    registry: toolRegistry,
    permissionsForTool: () => [],
    generatePlan: async ({ tools }) => {
      offered = tools;
      return JSON.stringify({ steps: [
        { kind: "write_files", files: [{ path: "index.html", content: "<h1>Hello</h1>" }] },
        { kind: "build" }, { kind: "test" }
      ] });
    }
  });
  assert.deepEqual(offered, []);
  assert.equal(result.ok, true);
});
