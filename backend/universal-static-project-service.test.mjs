import test from "node:test";
import assert from "node:assert/strict";
import { createStaticProjectArtifact } from "./universal-static-project-service.mjs";

test("creates a statically validated project without connected apps or external tools", async () => {
  let offeredTools = null;
  const result = await createStaticProjectArtifact({
    request: "Create a small static website",
    generatePlan: async ({ tools }) => {
      offeredTools = tools;
      return JSON.stringify({ steps: [
        { kind: "write_files", files: [
          { path: "index.html", content: '<!doctype html><html><head><link href="styles.css"></head><body><h1>Welcome</h1></body></html>' },
          { path: "styles.css", content: "body { font-family: sans-serif; }" }
        ] },
        { kind: "build" },
        { kind: "test" }
      ] });
    }
  });
  assert.deepEqual(offeredTools, []);
  assert.equal(result.ok, true);
  assert.equal(result.execution, "not-executed");
  assert.equal(result.artifact.entry, "index.html");
  assert.equal(result.artifact.files.length, 2);
  assert.equal(result.verification.artifactReady, true);
});

test("rejects plans that try to invoke a connected tool", async () => {
  const result = await createStaticProjectArtifact({
    request: "Create a website",
    generatePlan: async () => JSON.stringify({ steps: [
      { kind: "tool", toolId: "github_list_repositories", input: {} },
      { kind: "write_files", files: [{ path: "index.html", content: "<h1>Hello</h1>" }] },
      { kind: "build" }, { kind: "test" }
    ] })
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /Connected tools are not available/);
});

test("does not require or accept a connected app registry", async () => {
  const result = await createStaticProjectArtifact({
    request: "Create a page",
    generatePlan: async () => JSON.stringify({ steps: [
      { kind: "write_files", files: [{ path: "index.html", content: "<h1>Hello</h1>" }] },
      { kind: "build" }, { kind: "test" }
    ] })
  });
  assert.equal(result.ok, true);
});
