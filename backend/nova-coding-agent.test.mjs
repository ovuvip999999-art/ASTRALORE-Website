import test from "node:test";
import assert from "node:assert/strict";
import { createNovaCodingAgent } from "./nova-coding-agent.mjs";
import { verifyBehaviorPassport } from "./behavior-passport.mjs";

function harness(overrides = {}) {
  const calls = { inspect: 0, plan: 0, propose: 0, apply: 0, checks: 0, diagnose: 0, checkpoint: 0, rollback: 0 };
  const adapters = {
    inspectWorkspace: async ({ workspaceId }) => {
      calls.inspect++;
      return { workspaceId, files: [{ path: "src/index.js" }] };
    },
    planTask: async () => {
      calls.plan++;
      return {
        summary: "Implement requested feature",
        steps: [{ title: "Implement", description: "Update the affected files." }],
        checks: ["typecheck", "test"]
      };
    },
    proposePatch: async () => {
      calls.propose++;
      return { files: [{ path: "src/index.js", content: "export const ready = true;\n" }] };
    },
    applyPatch: async ({ files, deletions = [] }) => {
      calls.apply++;
      return { ok: true, changedFiles: [...files.map(file => file.path), ...deletions] };
    },
    runChecks: async () => {
      calls.checks++;
      return { results: [{ check: "typecheck", ok: true }, { check: "test", ok: true }] };
    },
    diagnoseFailures: async () => {
      calls.diagnose++;
      return ["A test assertion failed."];
    },
    createCheckpoint: async () => {
      calls.checkpoint++;
      return { checkpointId: "checkpoint-123" };
    },
    restoreCheckpoint: async () => { calls.rollback++; },
    ...overrides
  };
  return { agent: createNovaCodingAgent(adapters), calls };
}

test("Nova inspects, plans, edits and verifies a workspace", async () => {
  const { agent, calls } = harness();
  const result = await agent.run({ task: "Add a feature", workspaceId: "workspace_123456" });
  assert.equal(result.ok, true);
  assert.equal(result.status, "verified");
  assert.deepEqual(result.changedFiles, ["src/index.js"]);
  assert.equal(result.repairIterations, 0);
  assert.equal(calls.inspect, 1);
  assert.equal(calls.plan, 1);
  assert.equal(calls.apply, 1);
  assert.equal(calls.checks, 1);
  assert.equal(calls.rollback, 0);
});

test("Nova attaches an integrity-checked Behavior Passport when runner evidence is available", async () => {
  const evidence = {
    subject: { name: "formatLabel", version: "2.0.0", entrypoint: "src/format-label.js" },
    environment: { runtime: "node22", platform: "linux-x64" },
    observations: [{
      id: "basic-input", status: "passed", inputTypes: { value: "string" },
      outputType: "string", effects: [], stateChanges: []
    }]
  };
  const { agent } = harness({
    runChecks: async () => ({
      results: [{ check: "typecheck", ok: true }, { check: "test", ok: true }],
      behaviorEvidence: evidence
    })
  });
  const result = await agent.run({ task: "Verify component behavior", workspaceId: "workspace_123456" });
  assert.equal(result.status, "verified");
  assert.equal(result.behaviorPassport.format, "behavior-passport/v1");
  assert.equal((await verifyBehaviorPassport(result.behaviorPassport)).valid, true);
  assert.ok(result.trace.some(item => item.stage === "passport" && item.ok));
});

test("Nova accepts a verified passport returned by the isolated execution runner", async () => {
  const { createBehaviorPassport } = await import("./behavior-passport.mjs");
  const behaviorPassport = await createBehaviorPassport({
    subject: { name: "runner-fixture", version: "1.0.0", entrypoint: "package.json" },
    environment: { runtime: "node22", platform: "linux-container" },
    observations: [{
      id: "isolated-test-suite", status: "passed",
      inputTypes: { sourceManifest: "sha256" }, outputType: "test-suite:passed",
      effects: [], stateChanges: [], evidenceDigest: "b".repeat(64)
    }]
  });
  const { agent } = harness({
    runChecks: async () => ({
      results: [{ check: "typecheck", ok: true }, { check: "test", ok: true }],
      behaviorPassport
    })
  });
  const result = await agent.run({ task: "Verify component behavior", workspaceId: "workspace_123456" });
  assert.equal(result.status, "verified");
  assert.equal(result.behaviorPassport.integrity.digest, behaviorPassport.integrity.digest);
  assert.ok(result.trace.some(item => item.stage === "passport" && item.ok && item.source === "isolated-runner"));
});

test("invalid optional Behavior Passport evidence does not misreport a verified coding run", async () => {
  const { agent } = harness({
    runChecks: async () => ({
      results: [{ check: "typecheck", ok: true }, { check: "test", ok: true }],
      behaviorEvidence: { subject: {}, environment: {}, observations: [] }
    })
  });
  const result = await agent.run({ task: "Verify component behavior", workspaceId: "workspace_123456" });
  assert.equal(result.status, "verified");
  assert.equal(result.behaviorPassport, undefined);
  assert.ok(result.trace.some(item => item.stage === "passport" && !item.ok));
});

test("Nova diagnoses failures and retries within the configured repair bound", async () => {
  let run = 0;
  const { agent, calls } = harness({
    runChecks: async () => {
      run++;
      return { results: [
        { check: "typecheck", ok: true },
        { check: "test", ok: run > 1 }
      ] };
    }
  });
  const result = await agent.run({ task: "Fix the failing tests", workspaceId: "workspace_123456" });
  assert.equal(result.ok, true);
  assert.equal(result.repairIterations, 1);
  assert.equal(calls.propose, 2);
  assert.equal(calls.diagnose, 1);
  assert.equal(calls.rollback, 0);
});

test("Nova forwards real build diagnostics into its repair diagnosis", async () => {
  let iteration = 0, received;
  const { agent } = harness({
    runChecks: async () => ({ results: [{ check: "typecheck", ok: true }, { check: "test", ok: ++iteration > 1, diagnostics: { stdout: "Expected 2, received 1", stderr: "AssertionError", truncated: false } }] }),
    diagnoseFailures: async ({ failedChecks }) => { received = failedChecks[0].diagnostics; return ["The test expected the wrong value."]; }
  });
  const result = await agent.run({ task: "Fix the failing tests", workspaceId: "workspace_123456" });
  assert.equal(result.ok, true);
  assert.deepEqual(received, { stdout: "Expected 2, received 1", stderr: "AssertionError", truncated: false });
});

test("Nova rolls back when bounded repair attempts cannot pass checks", async () => {
  const { agent, calls } = harness({
    runChecks: async () => ({ results: [
      { check: "typecheck", ok: true },
      { check: "test", ok: false, summary: "test failed" }
    ] })
  });
  const result = await agent.run({ task: "Repair project", workspaceId: "workspace_123456" });
  assert.equal(result.ok, false);
  assert.equal(result.status, "checks_failed");
  assert.equal(result.changedFiles.length, 0);
  assert.equal(calls.propose, 4);
  assert.equal(calls.rollback, 1);
});

test("Nova rejects unsafe paths before applying any patch", async () => {
  const { agent, calls } = harness({
    proposePatch: async () => ({ files: [{ path: "../outside.js", content: "bad" }] })
  });
  const result = await agent.run({ task: "Change a file", workspaceId: "workspace_123456" });
  assert.equal(result.ok, false);
  assert.equal(calls.apply, 0);
  assert.equal(calls.rollback, 1);
});

test("Nova rejects model-generated shell commands and invalid check reports", async () => {
  const { agent, calls } = harness({
    proposePatch: async () => ({ command: "rm -rf /", files: [{ path: "src/index.js", content: "safe" }] }),
    runChecks: async () => ({ results: [{ check: "test", ok: true }, { check: "test", ok: true }] })
  });
  const result = await agent.run({ task: "Change a file", workspaceId: "workspace_123456" });
  assert.equal(result.ok, false);
  assert.equal(calls.apply, 0);
});

test("Nova rejects plans without a verification gate", async () => {
  const { agent, calls } = harness({
    planTask: async () => ({
      summary: "No checks",
      steps: [{ title: "Edit", description: "Edit source." }],
      checks: []
    })
  });
  const result = await agent.run({ task: "Change a file", workspaceId: "workspace_123456" });
  assert.equal(result.ok, false);
  assert.equal(calls.apply, 0);
});

test("Nova restores the checkpoint when a task is cancelled after editing", async () => {
  const controller = new AbortController();
  const { agent, calls } = harness({
    runChecks: async () => {
      controller.abort();
      return { results: [{ check: "typecheck", ok: true }, { check: "test", ok: true }] };
    }
  });
  const result = await agent.run({ task: "Change a file", workspaceId: "workspace_123456", signal: controller.signal });
  assert.equal(result.ok, false);
  assert.equal(result.status, "cancelled");
  assert.equal(calls.rollback, 1);
});


test("Nova can safely delete project files as part of a multi-file change", async () => {
  let received;
  const { agent } = harness({
    proposePatch: async () => ({
      files: [{ path: "src/new-feature.js", content: "export {};\n" }],
      deletions: ["src/obsolete.js"]
    }),
    applyPatch: async ({ files, deletions }) => {
      received = { files, deletions };
      return { ok: true, changedFiles: [...files.map(file => file.path), ...deletions] };
    }
  });
  const result = await agent.run({ task: "Replace the obsolete module", workspaceId: "workspace_123456" });
  assert.equal(result.ok, true);
  assert.deepEqual(received.deletions, ["src/obsolete.js"]);
  assert.deepEqual(result.changedFiles, ["src/new-feature.js", "src/obsolete.js"]);
});

test("Nova rejects duplicate verification check names from the trusted runner", async () => {
  const { agent, calls } = harness({
    runChecks: async () => ({ results: [
      { check: "test", ok: true },
      { check: "test", ok: true }
    ] })
  });
  const result = await agent.run({ task: "Change a file", workspaceId: "workspace_123456" });
  assert.equal(result.ok, false);
  assert.equal(calls.rollback, 1);
});

test("Nova validates task and workspace identity before touching adapters", async () => {
  const { agent, calls } = harness();
  const result = await agent.run({ task: "   ", workspaceId: "short" });
  assert.equal(result.status, "invalid_request");
  assert.equal(calls.inspect, 0);
});

test("Nova requires all adapters and a bounded repair limit", () => {
  assert.throws(() => createNovaCodingAgent(), /Missing Nova coding-agent adapter/);
  assert.throws(() => createNovaCodingAgent({
    inspectWorkspace() {}, planTask() {}, proposePatch() {}, applyPatch() {},
    runChecks() {}, diagnoseFailures() {}, createCheckpoint() {}, restoreCheckpoint() {},
    maxRepairIterations: 4
  }), /repair iteration limit/);
});
