import test from "node:test";
import assert from "node:assert/strict";
import { createNovaPersistentWorkspaceAdapters } from "./nova-persistent-workspace-adapters.mjs";

function fixture(overrides = {}) {
  const calls = [];
  let record = {
    ownerId: "user_12345678",
    workspaceId: "workspace_123456",
    revision: 1,
    files: [{ path: "src/index.js", content: "export const value = 1;\n" }]
  };
  const store = {
    readWorkspace: async args => {
      calls.push(["read", args]);
      if (args.ownerId !== record.ownerId) return null;
      return structuredClone(record);
    },
    writeWorkspace: async args => {
      calls.push(["write", args]);
      if (args.expectedRevision !== record.revision || args.ownerId !== record.ownerId) return { ok: false };
      record = { ...record, revision: record.revision + 1, files: structuredClone(args.files) };
      return { ok: true, revision: record.revision };
    },
    createCheckpoint: async args => {
      calls.push(["checkpoint", args]);
      return { checkpointId: "checkpoint_123456" };
    },
    restoreCheckpoint: async args => {
      calls.push(["restore", args]);
      return true;
    },
    ...overrides.store
  };
  const runner = {
    runChecks: async args => {
      calls.push(["checks", args]);
      return { results: args.checks.map(check => ({ check, ok: true, summary: "passed" })) };
    },
    ...overrides.runner
  };
  const adapters = createNovaPersistentWorkspaceAdapters({
    store, runner,
    planTask: async args => ({ summary: "plan", steps: [{ title: "edit", description: "edit source" }], checks: ["test"] }),
    proposePatch: async () => ({ files: [{ path: "src/index.js", content: "export const value = 2;\n" }] }),
    diagnoseFailures: async () => [],
    ...overrides.dependencies
  });
  return { adapters, calls, getRecord: () => structuredClone(record) };
}

const context = { userId: "user_12345678" };

test("loads a durable workspace with owner and revision context", async () => {
  const { adapters, calls } = fixture();
  const workspace = await adapters.inspectWorkspace({ workspaceId: "workspace_123456", context });
  assert.equal(workspace.revision, 1);
  assert.equal(workspace.files[0].path, "src/index.js");
  assert.equal(calls[0][1].ownerId, context.userId);
});

test("rejects cross-account workspace access", async () => {
  const { adapters } = fixture();
  await assert.rejects(
    adapters.inspectWorkspace({ workspaceId: "workspace_123456", context: { userId: "other_12345678" } }),
    /not found or is not owned/
  );
});

test("writes multi-file changes with compare-and-swap revision protection", async () => {
  const { adapters, getRecord } = fixture();
  const result = await adapters.applyPatch({
    workspaceId: "workspace_123456", context,
    files: [{ path: "src/new.js", content: "export {};\n" }],
    deletions: ["src/index.js"]
  });
  assert.equal(result.ok, true);
  assert.equal(result.revision, 2);
  assert.deepEqual(getRecord().files.map(file => file.path), ["src/new.js"]);
});

test("does not overwrite a concurrently changed workspace", async () => {
  const { adapters } = fixture({
    store: {
      writeWorkspace: async () => ({ ok: false })
    }
  });
  await assert.rejects(
    adapters.applyPatch({
      workspaceId: "workspace_123456", context,
      files: [{ path: "src/new.js", content: "export {};\n" }], deletions: []
    }),
    /changed concurrently/
  );
});

test("checkpoint restore is bound to the same owner and workspace", async () => {
  const { adapters, calls } = fixture();
  const checkpoint = await adapters.createCheckpoint({
    workspaceId: "workspace_123456",
    workspace: { workspaceId: "workspace_123456", revision: 1 },
    context
  });
  await adapters.restoreCheckpoint({ workspaceId: "workspace_123456", checkpoint, context });
  assert.equal(calls.some(call => call[0] === "restore"), true);
  await assert.rejects(
    adapters.restoreCheckpoint({
      workspaceId: "workspace_123456", checkpoint,
      context: { userId: "another_12345678" }
    }),
    /ownership validation/
  );
});

test("only fixed allowlisted checks reach the trusted runner", async () => {
  const { adapters, calls } = fixture();
  const result = await adapters.runChecks({
    workspaceId: "workspace_123456", checks: ["test"], context
  });
  assert.equal(result.results[0].ok, true);
  assert.deepEqual(calls.find(call => call[0] === "checks")[1].checks, ["test"]);
  await assert.rejects(
    adapters.runChecks({
      workspaceId: "workspace_123456", checks: ["test; rm -rf /"], context
    }),
    /unsupported verification plan/
  );
});

test("preserves bounded runner diagnostics for Nova repair", async () => {
  const { adapters } = fixture({ runner: { runChecks: async () => ({ results: [{ check: "test", ok: false, summary: "failed", diagnostics: { stdout: "expected 2, received 1", stderr: "AssertionError", truncated: false } }] }) } });
  const report = await adapters.runChecks({ workspaceId: "workspace_123456", checks: ["test"], context });
  assert.deepEqual(report.results[0].diagnostics, { stdout: "expected 2, received 1", stderr: "AssertionError", truncated: false });
});

test("rejects malformed runner reports", async () => {
  const { adapters } = fixture({
    runner: { runChecks: async () => ({ results: [{ check: "test", ok: "yes" }] }) }
  });
  await assert.rejects(
    adapters.runChecks({ workspaceId: "workspace_123456", checks: ["test"], context }),
    /invalid verification report/
  );
});

test("rejects unsafe and oversized persisted files", async () => {
  const { adapters } = fixture({
    store: {
      readWorkspace: async () => ({
        ownerId: context.userId, workspaceId: "workspace_123456",
        revision: 1, files: [{ path: "../secret", content: "no" }]
      })
    }
  });
  await assert.rejects(
    adapters.inspectWorkspace({ workspaceId: "workspace_123456", context }),
    /unsafe file/
  );
});
