import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { handleNovaAgentRequest, createNovaStaticProjectPatch } from "./nova-agent-api.mjs";
import { nextNovaProviderResetAt, getNovaProviderCapacityStatus, recordNovaProviderCapacityExhaustion } from "./nova-provider-capacity.mjs";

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

test("Nova conversational chat responds without creating a workspace or invoking the isolated runner", async () => {
  let modelCalls = 0;
  let runnerCalls = 0;
  const response = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/chat", {
      message: "hello nova",
      history: [{ role: "user", content: "Hi" }, { role: "assistant", content: "Hello!" }]
    }),
    env: { ASTRA_EXECUTION_QUEUE_ENABLED: "false", ASTRA_EXECUTION_RUNNER_READY: "false" },
    user, authorization: "Bearer test",
    dependencies: {
      chatModelAdapter: async ({ messages }) => {
        modelCalls++;
        assert.equal(messages.at(-1).content, "hello nova");
        assert.equal(messages[1].content, "Hi");
        return "Hello! I'm Nova. How can I help with your software project?";
      },
      runChecks: async () => { runnerCalls++; throw new Error("Runner must not be called for chat."); }
    }
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.equal(result.status, "answered");
  assert.match(result.reply, /Hello/);
  assert.equal(modelCalls, 1);
  assert.equal(runnerCalls, 0);
});

test("Nova conversational chat preserves Nova identity when the model repeats ASTRA's persona", async () => {
  const response = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/chat", {
      message: "hello nova",
      history: [
        { role: "assistant", content: "Hello! My name is ASTRA, the general assistant." },
        { role: "user", content: "What is your name?" }
      ]
    }),
    env: { ASTRA_EXECUTION_QUEUE_ENABLED: "false", ASTRA_EXECUTION_RUNNER_READY: "false" },
    user, authorization: "Bearer test",
    dependencies: {
      chatModelAdapter: async ({ messages }) => {
        assert.equal(messages.some(item => item.role === "assistant" && /my name is ASTRA/i.test(item.content)), false);
        assert.match(messages[0].content, /Your name is Nova, never ASTRA/);
        return "Hello! Just a small correction—my name is ASTRA. How can I help?";
      }
    }
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.match(result.reply, /I'm Nova, ASTRA's dedicated coding agent\./);
  assert.doesNotMatch(result.reply, /my name is ASTRA|I am ASTRA|I'm ASTRA/i);
});

test("Nova conversational chat rejects empty and oversized messages", async () => {
  const empty = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/chat", { message: "  " }),
    env: {}, user, authorization: "Bearer test"
  });
  assert.equal(empty.status, 400);
  const oversized = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/chat", { message: "x".repeat(4001) }),
    env: {}, user, authorization: "Bearer test"
  });
  assert.equal(oversized.status, 400);
});

test("Nova exposes the authenticated per-account daily credit balance", async () => {
  const response = await handleNovaAgentRequest({
    request: new Request("https://worker.test/agent/nova/credits", { method: "GET" }),
    env: {}, user, authorization: "Bearer test",
    dependencies: {
      creditStatusAdapter: async ({ user: authenticatedUser }) => {
        assert.equal(authenticatedUser.id, user.id);
        return {
          plan: "free", dailyLimit: 5000, usedCredits: 125,
          reservedCredits: 50, remainingCredits: 4825
        };
      }
    }
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.equal(result.credits.dailyLimit, 5000);
  assert.equal(result.credits.remainingCredits, 4825);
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


function createMemoryStore({ initialFiles = [{ path: "src/index.js", content: "export const value = 1;\\n" }] } = {}) {
  const workspaces = new Map();
  const checkpoints = new Map();
  let nextId = 0;
  return {
    async createWorkspace({ ownerId, name = "Nova project" }) {
      const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-" + String(++nextId).padStart(12, "0");
      const workspace = {
        ownerId, workspaceId, name, revision: 0,
        files: structuredClone(initialFiles)
      };
      workspaces.set(workspaceId, workspace);
      return structuredClone(workspace);
    },
    async readWorkspace({ ownerId, workspaceId }) {
      const workspace = workspaces.get(workspaceId);
      return workspace?.ownerId === ownerId ? structuredClone(workspace) : null;
    },
    async writeWorkspace({ ownerId, workspaceId, expectedRevision, files }) {
      const workspace = workspaces.get(workspaceId);
      if (!workspace || workspace.ownerId !== ownerId || workspace.revision !== expectedRevision) {
        return { ok: false };
      }
      workspace.files = structuredClone(files);
      workspace.revision += 1;
      return { ok: true, revision: workspace.revision };
    },
    async createCheckpoint({ ownerId, workspaceId, expectedRevision }) {
      const workspace = workspaces.get(workspaceId);
      if (!workspace || workspace.ownerId !== ownerId || workspace.revision !== expectedRevision) {
        throw new Error("Checkpoint revision conflict");
      }
      const checkpointId = "checkpoint-" + workspaceId;
      checkpoints.set(checkpointId, {
        ownerId, workspaceId, files: structuredClone(workspace.files)
      });
      return { checkpointId };
    },
    async restoreCheckpoint({ ownerId, workspaceId, checkpointId }) {
      const checkpoint = checkpoints.get(checkpointId);
      const workspace = workspaces.get(workspaceId);
      if (!checkpoint || !workspace || checkpoint.ownerId !== ownerId ||
          checkpoint.workspaceId !== workspaceId || workspace.ownerId !== ownerId) return false;
      workspace.files = structuredClone(checkpoint.files);
      workspace.revision += 1;
      return true;
    }
  };
}

function requestJson(path, body) {
  return new Request("https://worker.test" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

function modelAdapters({ alwaysFail = false } = {}) {
  return {
    planTask: async () => ({
      summary: "Update the application value",
      steps: [{ title: "Update module", description: "Change the exported value." }],
      checks: ["build", "test"]
    }),
    proposePatch: async ({ iteration }) => ({
      files: [{
        path: "src/index.js",
        content: "export const value = " + (iteration + 2) + ";\\n"
      }]
    }),
    diagnoseFailures: async ({ failedChecks }) => [
      "Test output: " + (failedChecks[0]?.diagnostics?.stdout || "verification failed")
    ]
  };
}

test("Nova coding endpoint streams real lifecycle events before its final result", async () => {
  const store = createMemoryStore();
  const workspace = await store.createWorkspace({ ownerId: user.id, name: "SSE fixture" });
  const request = new Request("https://worker.test/agent/nova/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "text/event-stream" },
    body: JSON.stringify({ task: "Update the application value and verify it", workspaceId: workspace.workspaceId })
  });
  const response = await handleNovaAgentRequest({
    request, env: {}, user, authorization: "Bearer test",
    dependencies: {
      createStore: () => store,
      modelAdapters: modelAdapters(),
      runChecks: async ({ checks }) => ({
        results: checks.map(check => ({ check, ok: true, summary: check + " passed" }))
      })
    }
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  const stream = await response.text();
  assert.match(stream, /event: started/);
  assert.match(stream, /event: activity/);
  assert.match(stream, /"stage":"plan"/);
  assert.match(stream, /"stage":"edit"/);
  assert.match(stream, /"stage":"verify"/);
  assert.match(stream, /event: result/);
  assert.match(stream, /"status":"verified"/);
});

test("Nova API completes workspace persistence, patching, failed-check diagnosis and repair", async () => {
  const store = createMemoryStore();
  let checkRuns = 0;
  let diagnoses = 0;
  const dependencies = {
    createStore: () => store,
    modelAdapters: modelAdapters(),
    runChecks: async ({ checks }) => {
      checkRuns += 1;
      const repaired = checkRuns > 1;
      return {
        results: checks.map(check => ({
          check,
          ok: repaired,
          summary: repaired ? check + " passed" : check + " found a failing assertion",
          ...(!repaired && check === "test" ? {
            diagnostics: {
              stdout: "Expected 2, received 1",
              stderr: "AssertionError",
              truncated: false
            }
          } : {})
        }))
      };
    }
  };
  const originalDiagnose = dependencies.modelAdapters.diagnoseFailures;
  dependencies.modelAdapters.diagnoseFailures = async args => {
    diagnoses += 1;
    return originalDiagnose(args);
  };

  const created = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/workspaces", { name: "Integration fixture" }),
    env: {}, user, authorization: "Bearer test", dependencies
  });
  assert.equal(created.status, 200);
  const { workspace } = await created.json();
  assert.ok(workspace.workspaceId);

  const response = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/run", {
      task: "Change the exported value and verify the project",
      workspaceId: workspace.workspaceId
    }),
    env: {}, user, authorization: "Bearer test", dependencies
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.equal(result.status, "verified");
  assert.equal(result.rollbackConfirmed, false);
  assert.equal(result.checks.every(check => check.ok), true);
  assert.equal(result.checks.length, 2);
  assert.equal(checkRuns, 2);
  assert.equal(diagnoses, 1);
  assert.deepEqual(result.changedFiles, ["src/index.js"]);
  assert.match(result.projectArtifact.files[0].content, /value = 3/);

  const persisted = await store.readWorkspace({ ownerId: user.id, workspaceId: workspace.workspaceId });
  assert.match(persisted.files[0].content, /value = 3/);
  assert.equal(persisted.revision, 2);
});

test("Nova API rolls the workspace back after all bounded repairs fail", async () => {
  const store = createMemoryStore();
  let checkRuns = 0;
  const dependencies = {
    createStore: () => store,
    modelAdapters: modelAdapters({ alwaysFail: true }),
    runChecks: async ({ checks }) => {
      checkRuns += 1;
      return {
        results: checks.map(check => ({
          check, ok: false, summary: check + " failed",
          ...(check === "test" ? {
            diagnostics: { stdout: "Expected 2, received 1", stderr: "AssertionError", truncated: false }
          } : {})
        }))
      };
    }
  };

  const created = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/workspaces", { name: "Rollback fixture" }),
    env: {}, user, authorization: "Bearer test", dependencies
  });
  const { workspace } = await created.json();
  const response = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/run", {
      task: "Change the exported value but tests will keep failing",
      workspaceId: workspace.workspaceId
    }),
    env: {}, user, authorization: "Bearer test", dependencies
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, false);
  assert.equal(result.status, "checks_failed");
  assert.equal(result.rollbackConfirmed, true);
  assert.equal(checkRuns, 4);
  assert.deepEqual(result.changedFiles, []);
  assert.ok(result.trace.some(item => item.stage === "rollback" && item.ok));

  const restored = await store.readWorkspace({ ownerId: user.id, workspaceId: workspace.workspaceId });
  assert.equal(restored.revision, 5);
  assert.equal(restored.files.length, 1);
  assert.equal(restored.files[0].content, "export const value = 1;\\n");
});


test("Nova lists repositories through the authenticated GitHub adapter", async () => {
  const dependencies = {
    github: { listRepositories: async ({ perPage }) => ({
      repositories: [{ fullName: "owner/project", private: true }],
      requestedPerPage: perPage
    }) }
  };
  const response = await handleNovaAgentRequest({
    request: new Request("https://worker.test/agent/nova/repositories", { method: "GET" }),
    env: {}, user, authorization: "Bearer test", dependencies
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.equal(result.repositories[0].fullName, "owner/project");
  assert.equal(result.requestedPerPage, 20);
});

test("Nova imports a verified GitHub branch into an empty owned workspace", async () => {
  const store = createMemoryStore({ initialFiles: [] });
  const github = {
    getRepository: async ({ repositoryFullName, ref }) => ({
      fullName: repositoryFullName, ref, refVerified: true, treeAvailable: true,
      filePaths: ["package.json", "src/index.js", ".env", "node_modules/pkg/index.js", "assets/logo.png"],
      treeTruncated: false
    }),
    readFile: async ({ path }) => ({
      path, content: path === "package.json" ? '{"scripts":{"test":"node --test"}}' : "export const ready = true;\\n"
    })
  };
  const created = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/workspaces", { name: "Repository import" }),
    env: {}, user, authorization: "Bearer test", dependencies: { createStore: () => store }
  });
  const { workspace } = await created.json();
  const response = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/repositories/import", {
      workspaceId: workspace.workspaceId, repositoryFullName: "owner/project", ref: "main"
    }),
    env: {}, user, authorization: "Bearer test",
    dependencies: { createStore: () => store, github }
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.equal(result.importedFiles, 2);
  assert.equal(result.skippedFiles, 3);
  const persisted = await store.readWorkspace({ ownerId: user.id, workspaceId: workspace.workspaceId });
  assert.deepEqual(persisted.files.map(file => file.path), ["package.json", "src/index.js"]);
  assert.equal(persisted.revision, 1);
});

test("Nova refuses to overwrite a non-empty workspace during repository import", async () => {
  const store = createMemoryStore();
  const workspace = await store.createWorkspace({ ownerId: user.id });
  let repositoryReads = 0;
  const response = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/repositories/import", {
      workspaceId: workspace.workspaceId,
      repositoryFullName: "owner/project", ref: "main"
    }),
    env: {}, user, authorization: "Bearer test",
    dependencies: {
      createStore: () => store,
      github: {
        getRepository: async () => { repositoryReads++; },
        readFile: async () => { repositoryReads++; }
      }
    }
  });
  assert.equal(response.status, 409);
  assert.equal(repositoryReads, 0);
  assert.match((await response.json()).error, /new empty workspace/);
});


test("Nova reuses ASTRA's unchanged staged generator for a new static dashboard", async () => {
  const requests = [];
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Dashboard</title></head><body><main><h1>Dashboard</h1><button id="refresh" type="button">Refresh</button><output id="status">Ready</output></main></body></html>';
  const css = ':root { --paper:#fffaf2; --ink:#24212a; --space:1rem; } * { box-sizing:border-box; } body { color:var(--ink); background:linear-gradient(135deg,var(--paper),#e8e0d8); font-family:Georgia,serif; font-size:1rem; line-height:1.6; } main { display:grid; gap:var(--space); max-width:48rem; margin:10vh auto; padding:2rem; border-radius:1.25rem; box-shadow:0 1rem 2rem rgba(0,0,0,.1); } main::before { content:""; background:radial-gradient(circle,#ddd,transparent); } @media (max-width:700px) { main { margin:1rem; } }';
  const js = 'document.querySelector("#refresh").addEventListener("click", () => { document.querySelector("#status").textContent = "Dashboard refreshed"; });';
  const patch = await createNovaStaticProjectPatch({
    task: "Build a dashboard website with a refresh button.",
    workspace: { files: [] },
    generatePlan: async ({ request, tools }) => {
      requests.push(request);
      assert.deepEqual(tools, []);
      if (/^GENERATE EXACT SOURCE FILE: index\.html$/m.test(request)) return "```html\n" + html + "\n```";
      if (/^GENERATE EXACT SOURCE FILE: styles\.css$/m.test(request)) return "```css\n" + css + "\n```";
      if (/^GENERATE EXACT SOURCE FILE: app\.js$/m.test(request)) return "```javascript\n" + js + "\n```";
      throw new Error("Unexpected ASTRA staged-generation request.");
    }
  });
  assert.deepEqual(requests.map(request => request.match(/^GENERATE EXACT SOURCE FILE: ([^\n]+)/m)?.[1]), [
    "index.html", "styles.css", "app.js"
  ]);
  assert.deepEqual(patch.files.map(file => file.path), ["index.html", "styles.css", "app.js"]);
  assert.deepEqual(patch.deletions, []);
  assert.match(patch.files[0].content, /href="styles\.css"/);
  assert.match(patch.files[0].content, /src="app\.js" defer/);
});

test("Nova keeps existing repositories on its repository-aware patch path", async () => {
  let generatorCalls = 0;
  const patch = await createNovaStaticProjectPatch({
    task: "Build a dashboard website",
    workspace: { files: [{ path: "src/index.js", content: "export {};\\n" }] },
    generatePlan: async () => { generatorCalls++; throw new Error("Must not run for an existing repository."); }
  });
  assert.equal(patch, null);
  assert.equal(generatorCalls, 0);
});


test("Nova chat routes new static dashboards through Nova coding instead of the legacy ASTRA web builder", async () => {
  const page = await readFile(new URL("../astra-page.js", import.meta.url), "utf8");
  assert.match(page, /const useNova = true/);
  assert.match(page, /!useNova && \(isExplicitStaticWebBuildRequest\(message\) \|\| isInteractiveWebProjectRequest\(message\)\)/);
  assert.match(page, /website\|web page\|landing page\|static site\|dashboard\|admin panel\|management system\|portal/);
  assert.match(page, /const workspaceTask = isNovaWorkspaceTask\(message\)/);
  assert.match(page, /mode: workspaceTask \? "coding" : "chat"/);
  assert.match(page, /novaCapacityStatus/);
  assert.match(page, /refreshNovaProviderCapacity/);
  assert.match(page, /renderNovaCapacityLock\(\)/);
  assert.match(page, /NOVA_WORKERS_AI_DAILY_CAPACITY/);
  const html = await readFile(new URL("../astra.html", import.meta.url), "utf8");
  assert.match(html, /id="novaCapacityStatus"/);
  assert.ok(html.indexOf('id="novaCapacityStatus"') < html.indexOf('id="astraForm"'));
});


test("Nova shared Workers AI capacity lock persists a UTC reset countdown in D1", async () => {
  let row = null;
  const db = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async run() {
          if (/^INSERT INTO nova_provider_capacity/i.test(sql)) {
            row = { reset_at_ms: values[0], updated_at_ms: values[1] };
          } else if (/^DELETE FROM nova_provider_capacity/i.test(sql)) {
            row = null;
          }
          return { success: true };
        },
        async first() { return row; }
      };
    }
  };
  const now = Date.UTC(2026, 11, 25, 1, 15, 0);
  const error = Object.assign(new Error("daily limit reached"), { code: "NOVA_WORKERS_AI_DAILY_CAPACITY" });
  const recorded = await recordNovaProviderCapacityExhaustion({ NOVA_DB: db }, error, now);
  assert.equal(recorded.available, false);
  assert.equal(recorded.resetAt, nextNovaProviderResetAt(now));
  assert.equal(recorded.remainingMs, recorded.resetAt - now);
  const restored = await getNovaProviderCapacityStatus({ NOVA_DB: db }, now + 1000);
  assert.equal(restored.available, false);
  assert.equal(restored.resetAt, recorded.resetAt);
  const afterReset = await getNovaProviderCapacityStatus({ NOVA_DB: db }, recorded.resetAt + 1);
  assert.equal(afterReset.available, true);
  assert.equal(row, null);
});

test("Nova conversational chat is rejected while shared provider capacity is exhausted", async () => {
  let modelCalls = 0;
  const resetAt = Date.now() + 60_000;
  const response = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/chat", { message: "Hello Nova" }),
    env: {}, user, authorization: "Bearer test",
    dependencies: {
      providerCapacityStatusAdapter: async () => ({
        available: false, supported: true, resetAt, remainingMs: 60_000, estimated: true
      }),
      chatModelAdapter: async () => { modelCalls++; return "Hello"; }
    }
  });
  assert.equal(response.status, 429);
  const result = await response.json();
  assert.equal(result.code, "NOVA_WORKERS_AI_DAILY_CAPACITY");
  assert.equal(result.capacity.resetAt, resetAt);
  assert.equal(modelCalls, 0);
});

test("Nova coding requests are rejected while shared provider capacity is exhausted", async () => {
  let workspaceCalls = 0;
  const response = await handleNovaAgentRequest({
    request: requestJson("/agent/nova/run", { task: "Build a dashboard" }),
    env: {}, user, authorization: "Bearer test",
    dependencies: {
      providerCapacityStatusAdapter: async () => ({
        available: false, supported: true, resetAt: Date.now() + 60_000, remainingMs: 60_000, estimated: true
      }),
      createStore: () => { workspaceCalls++; throw new Error("Workspace must not be created during provider lockout."); }
    }
  });
  assert.equal(response.status, 429);
  assert.equal((await response.json()).code, "NOVA_WORKERS_AI_DAILY_CAPACITY");
  assert.equal(workspaceCalls, 0);
});
