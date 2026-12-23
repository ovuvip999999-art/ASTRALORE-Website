import test from "node:test";
import assert from "node:assert/strict";
import { createUniversalCreationPipeline } from "./universal-creation-pipeline.mjs";

function harness(overrides = {}) {
  const calls = [];
  const workspace = {
    files: [],
    async writeFiles(files) { this.files.push(...files); calls.push("write"); return { written: files.length }; }
  };
  const tool = {
    id: "research", sideEffect: false,
    async execute(input) { calls.push("tool:" + input.query); return { answer: "researched" }; }
  };
  const pipeline = createUniversalCreationPipeline({
    discoverTools: async () => { calls.push("discover"); return [tool]; },
    planProject: async () => { calls.push("plan"); return { steps: [
      { kind: "tool", toolId: "research", input: { query: "requirements" } },
      { kind: "write_files", files: [{ path: "src/main.js", content: "export const answer = 42;" }] },
      { kind: "build", spec: { target: "static" } },
      { kind: "test", spec: { command: "unit" } }
    ] }; },
    createWorkspace: async () => { calls.push("workspace"); return workspace; },
    buildProject: async () => { calls.push("build"); return { ok: true }; },
    testProject: async () => { calls.push("test"); return { passed: 1 }; },
    verifyProject: async () => { calls.push("verify"); return { ok: true, checks: ["files", "build", "tests"] }; },
    ...overrides
  });
  return { pipeline, calls, workspace };
}

test("plans, discovers, composes tools, writes files, builds, tests and verifies", async () => {
  const { pipeline, calls, workspace } = harness();
  const result = await pipeline.run("Create a small JavaScript project");
  assert.equal(result.ok, true);
  assert.deepEqual(calls, ["discover", "plan", "workspace", "tool:requirements", "write", "build", "test", "verify"]);
  assert.equal(workspace.files[0].path, "src/main.js");
  assert.deepEqual(result.verification.checks, ["files", "build", "tests"]);
});

test("allows model project planning more time than local pipeline stages", async () => {
  const { pipeline } = harness({
    timeoutMs: 100,
    planTimeoutMs: 300,
    planProject: async () => {
      await new Promise(resolve => setTimeout(resolve, 150));
      return { steps: [
        { kind: "write_files", files: [{ path: "index.html", content: "<h1>Invitation</h1>" }] },
        { kind: "build" },
        { kind: "test" }
      ] };
    }
  });
  const result = await pipeline.run("Create a wedding invitation website");
  assert.equal(result.ok, true);
  assert.equal(result.trace.find(item => item.stage === "plan")?.ok, true);
});

test("accepts the ten-minute bounded planning allowance", async () => {
  const { pipeline } = harness({ planTimeoutMs: 600000 });
  assert.equal((await pipeline.run("Create a project")).ok, true);
  assert.throws(() => createUniversalCreationPipeline({ discoverTools: async () => [], planProject: async () => ({ steps: [{ kind: "build" }] }), createWorkspace: async () => ({}), buildProject: async () => ({}), testProject: async () => ({}), verifyProject: async () => ({ ok: true }), planTimeoutMs: 600001 }), /planning timeout is invalid/);
});

test("requires explicit approval before any consequential tool action", async () => {
  const { pipeline, calls } = harness({
    discoverTools: async () => [{ id: "publish", sideEffect: true, execute: async () => { calls.push("publish"); } }],
    planProject: async () => ({ steps: [{ kind: "tool", toolId: "publish", input: {}, sideEffect: true }] }),
    requestApproval: async () => false
  });
  const result = await pipeline.run("Publish the project");
  assert.equal(result.ok, false);
  assert.equal(result.cancelled, true);
  assert.equal(calls.includes("publish"), false);
});

test("executes consequential tools only after approval", async () => {
  const calls = [];
  const { pipeline } = harness({
    discoverTools: async () => [{ id: "publish", sideEffect: true, execute: async () => { calls.push("publish"); return { published: true }; } }],
    planProject: async () => ({ steps: [{ kind: "tool", toolId: "publish", input: {}, sideEffect: true }] }),
    requestApproval: async () => { calls.push("approved"); return true; },
    verifyProject: async () => ({ ok: true })
  });
  const result = await pipeline.run("Publish the project");
  assert.equal(result.ok, true);
  assert.deepEqual(calls, ["approved", "publish"]);
});

test("rejects path traversal, duplicate paths, oversized manifests and undiscovered tools", async () => {
  for (const files of [
    [{ path: "../secret", content: "x" }],
    [{ path: "a.js", content: "1" }, { path: "a.js", content: "2" }],
    [{ path: "a.js", content: "x".repeat(40001) }]
  ]) {
    const { pipeline } = harness({ planProject: async () => ({ steps: [{ kind: "write_files", files }] }) });
    assert.equal((await pipeline.run("Create files")).ok, false);
  }
  const { pipeline } = harness({ planProject: async () => ({ steps: [{ kind: "tool", toolId: "not-discovered" }] }) });
  assert.equal((await pipeline.run("Use a tool")).ok, false);
});

test("stops safely and invokes recovery when build or verification fails", async () => {
  let recovered = false;
  const { pipeline } = harness({
    buildProject: async () => { throw new Error("build failed"); },
    recoverProject: async ({ failedStage }) => { recovered = failedStage === "build"; return { ok: true, message: "cleaned staging" }; }
  });
  const result = await pipeline.run("Build a project");
  assert.equal(result.ok, false);
  assert.equal(result.stage, "build");
  assert.equal(result.trace.at(-1).stage, "build");
  assert.equal(result.trace.at(-1).ok, false);
  assert.equal(recovered, true);
  assert.deepEqual(result.recovery, { ok: true, message: "cleaned staging" });
});

test("blocks side effects when approval service is missing", async () => {
  const { pipeline } = harness({
    discoverTools: async () => [{ id: "publish", sideEffect: true, execute: async () => ({}) }],
    planProject: async () => ({ steps: [{ kind: "tool", toolId: "publish", sideEffect: true }] })
  });
  const result = await pipeline.run("Publish");
  assert.equal(result.ok, false);
  assert.match(result.error, /Approval service is unavailable/);
});

test("requires explicit build and test stages before writing project files", async () => {
  for (const steps of [
    [{ kind: "write_files", files: [{ path: "index.html", content: "<h1>Hi</h1>" }] }],
    [
      { kind: "write_files", files: [{ path: "index.html", content: "<h1>Hi</h1>" }] },
      { kind: "build" }
    ]
  ]) {
    const { pipeline, calls } = harness({ planProject: async () => ({ steps }) });
    const result = await pipeline.run("Create a static website");
    assert.equal(result.ok, false);
    assert.match(result.error, /explicit build and test stages/);
    assert.equal(calls.includes("workspace"), false);
  }
});
