import test from "node:test";
import assert from "node:assert/strict";
import {
  createAgentActionRegistry,
  executeAgentPlan,
  validateAgentPlan
} from "./agent-runtime.mjs";

function makeRegistry({ sideEffect = false, outputClassification = "public" } = {}) {
  const registry = createAgentActionRegistry({ timeoutMs: 1000 });
  registry.register({
    id: "google_read_profile",
    appId: "google",
    name: "Read Google profile",
    description: "Reads a small profile record.",
    permissions: ["account.read"],
    enabled: true,
    sideEffect: false,
    connectionRequired: true,
    outputClassification,
    validateInput: input => input && Object.keys(input).length === 0 ? {} : null,
    handler: async () => ({ displayName: "ASTRA User" })
  });
  registry.register({
    id: "notion_create_page",
    appId: "notion",
    name: "Create Notion page",
    description: "Creates a page in the connected Notion workspace.",
    permissions: ["account.write"],
    enabled: true,
    sideEffect,
    connectionRequired: true,
    outputClassification: "private",
    validateInput: input => typeof input?.title === "string" && input.title.length <= 100
      ? { title: input.title }
      : null,
    handler: async (input, context) => ({
      title: input.title,
      idempotencyKey: context.idempotencyKey
    })
  });
  return registry;
}

test("registers app-scoped actions without exposing handlers", () => {
  const registry = makeRegistry();
  const catalog = registry.describe();
  assert.equal(catalog.length, 2);
  assert.equal(catalog[0].appId, "google");
  assert.equal("handler" in catalog[0], false);
});

test("rejects malformed, duplicate, and permissionless side-effect definitions", () => {
  const registry = createAgentActionRegistry();
  const definition = {
    id: "notion_create_page", appId: "notion", name: "Create page",
    description: "Creates a page.", permissions: ["account.write"],
    enabled: true, sideEffect: true, connectionRequired: true,
    outputClassification: "private", validateInput: input => input,
    handler: async () => ({})
  };
  registry.register(definition);
  assert.throws(() => registry.register(definition), /already registered/);
  assert.throws(() => registry.register({ ...definition, id: "another_action", permissions: [] }));
  assert.throws(() => registry.register({ ...definition, id: "bad_permission", permissions: ["root.access"] }));
});

test("requires both declared permissions and a connected app", async () => {
  const registry = makeRegistry();
  const deniedPermission = await registry.execute("google_read_profile", {}, { connectedApps: ["google"] });
  assert.equal(deniedPermission.ok, false);
  const deniedConnection = await registry.execute("google_read_profile", {}, { permissions: ["account.read"] });
  assert.equal(deniedConnection.ok, false);
  const allowed = await registry.execute("google_read_profile", {}, {
    permissions: ["account.read"], connectedApps: ["google"]
  });
  assert.equal(allowed.ok, true);
});

test("side effects fail closed without a single-use approval verifier and idempotency key", async () => {
  const registry = makeRegistry({ sideEffect: true });
  const input = { title: "Project notes" };
  const missingVerifier = await registry.execute("notion_create_page", input, {
    permissions: ["account.write"], connectedApps: ["notion"],
    idempotencyKey: "0123456789abcdef"
  });
  assert.equal(missingVerifier.ok, false);
  const missingKey = await registry.execute("notion_create_page", input, {
    permissions: ["account.write"], connectedApps: ["notion"],
    verifyApproval: async () => true
  });
  assert.equal(missingKey.ok, false);
});

test("verifies approval against the exact normalized action and passes idempotency key", async () => {
  const registry = makeRegistry({ sideEffect: true });
  let seen = null;
  const result = await registry.execute("notion_create_page", { title: "Project notes" }, {
    permissions: ["account.write"], connectedApps: ["notion"],
    approval: { token: "opaque" },
    idempotencyKey: "0123456789abcdef",
    verifyApproval: async request => {
      seen = request;
      return request.actionId === "notion_create_page" &&
        request.appId === "notion" &&
        request.input.title === "Project notes" &&
        request.approval.token === "opaque";
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.output.idempotencyKey, "0123456789abcdef");
  assert.equal(seen.actionId, "notion_create_page");
});

test("validates bounded plans and rejects unknown, disabled, or malformed actions", () => {
  const registry = makeRegistry();
  assert.equal(validateAgentPlan({ steps: [{ action: "google_read_profile", input: {} }] }, registry).ok, true);
  assert.equal(validateAgentPlan({ steps: [{ action: "shell", input: {} }] }, registry).ok, false);
  assert.equal(validateAgentPlan({ steps: [{ action: "google_read_profile", input: [] }] }, registry).ok, false);
  assert.equal(validateAgentPlan({ steps: Array(6).fill({ action: "google_read_profile", input: {} }) }, registry).ok, false);
  registry.setEnabled("google_read_profile", false);
  assert.equal(validateAgentPlan({ steps: [{ action: "google_read_profile", input: {} }] }, registry).ok, false);
});

test("normalizes harmless planner metadata while strictly validating action and input", () => {
  const registry = makeRegistry();
  const withMetadata = {
    steps: [{
      action: "google_read_profile",
      input: {},
      explanation: "Read the connected profile",
      confidence: 0.98,
      appId: "google"
    }]
  };
  const accepted = validateAgentPlan(withMetadata, registry);
  assert.equal(accepted.ok, true);
  assert.deepEqual(accepted.steps, [{ action: "google_read_profile", input: {} }]);

  assert.equal(validateAgentPlan({ steps: [{
    action: "not_registered",
    input: {},
    explanation: "metadata cannot authorize an unknown action"
  }] }, registry).ok, false);
  assert.equal(validateAgentPlan({ steps: [{
    action: "google_read_profile",
    input: { unexpected: true },
    explanation: "metadata cannot bypass input validation"
  }] }, registry).ok, false);
});

test("executes a cross-app plan sequentially with per-app permissions", async () => {
  const registry = makeRegistry({ sideEffect: true });
  const plan = { steps: [
    { action: "google_read_profile", input: {} },
    { action: "notion_create_page", input: { title: "Project notes" } }
  ] };
  const result = await executeAgentPlan(plan, registry, {
    connectedApps: ["google", "notion"],
    permissionsForAction: id => id === "google_read_profile" ? ["account.read"] : ["account.write"],
    approvalForStep: () => ({ token: "one-time-approval" }),
    idempotencyKeyForStep: () => "0123456789abcdef",
    verifyApproval: async request => request.actionId === "notion_create_page" &&
      request.input.title === "Project notes"
  });
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 2);
  assert.equal(result.results[1].appId, "notion");
});

test("blocks private cross-app data hand-off until separately approved", async () => {
  const registry = makeRegistry({ sideEffect: true, outputClassification: "private" });
  const plan = { steps: [
    { action: "google_read_profile", input: {} },
    { action: "notion_create_page", input: {
      title: { $result: { step: 0, path: ["displayName"] } }
    } }
  ] };
  const options = {
    connectedApps: ["google", "notion"],
    permissionsForAction: id => id === "google_read_profile" ? ["account.read"] : ["account.write"]
  };
  const denied = await executeAgentPlan(plan, registry, options);
  assert.equal(denied.ok, false);
  assert.match(denied.results[1].error, /Private data/);
  const approved = await executeAgentPlan(plan, registry, {
    ...options,
    approvalForStep: () => ({ token: "one-time-approval" }),
    idempotencyKeyForStep: () => "0123456789abcdef",
    verifyApproval: async request => request.actionId === "notion_create_page",
    verifyDataHandoff: async request => request.fromAppId === "google" && request.toActionId === "notion_create_page"
  });
  assert.equal(approved.ok, true);
  assert.equal(approved.results[1].output.title, "ASTRA User");
});

test("does not execute later actions after an earlier failure", async () => {
  const registry = makeRegistry();
  let laterCalls = 0;
  registry.register({
    id: "fail_action", appId: "google", name: "Fail", description: "Fails safely.",
    permissions: ["account.read"], enabled: true, sideEffect: false,
    connectionRequired: true, outputClassification: "public",
    validateInput: () => ({}), handler: async () => { throw new Error("failure"); }
  });
  registry.register({
    id: "later_action", appId: "notion", name: "Later", description: "Must not run after failure.",
    permissions: ["account.write"], enabled: true, sideEffect: true,
    connectionRequired: true, outputClassification: "private",
    validateInput: () => ({}), handler: async () => { laterCalls++; return {}; }
  });
  const result = await executeAgentPlan({ steps: [
    { action: "fail_action", input: {} },
    { action: "later_action", input: {} }
  ] }, registry, {
    connectedApps: ["google", "notion"],
    permissionsForAction: () => ["account.read", "account.write"]
  });
  assert.equal(result.ok, false);
  assert.equal(laterCalls, 0);
});

test("rejects forward, private-object, and unsafe result references", () => {
  const registry = makeRegistry();
  const forward = { steps: [
    { action: "notion_create_page", input: { title: { $result: { step: 1, path: ["x"] } } } },
    { action: "google_read_profile", input: {} }
  ] };
  assert.equal(validateAgentPlan(forward, registry).ok, false);
  const objectReference = { steps: [
    { action: "google_read_profile", input: {} },
    { action: "notion_create_page", input: { title: { $result: { step: 0, path: [] } } } }
  ] };
  assert.equal(validateAgentPlan(objectReference, registry).ok, false);
});


test("preserves safe provider diagnostics when an action handler fails", async () => {
  const registry = createAgentActionRegistry({ timeoutMs: 1000 });
  registry.register({
    id: "github_dispatch_build", appId: "github", name: "Dispatch build",
    description: "Starts an isolated build.", permissions: ["account.write", "network.write"],
    enabled: true, sideEffect: true, connectionRequired: true, outputClassification: "private",
    validateInput: input => input && input.ref === "feature/test" ? { ref: input.ref } : null,
    handler: async () => {
      const error = new Error("GitHub rejected workflow dispatch.");
      error.code = "GITHUB_ACTIONS_PERMISSION_REQUIRED";
      error.httpStatus = 403;
      error.githubDiagnostics = { endpoint: "GET /repos", responseHost: "api.github.com", bodyType: "json_error_message", message: "Not Found", ignored: "do-not-expose" };
      throw error;
    }
  });
  const result = await registry.execute("github_dispatch_build", { ref: "feature/test" }, {
    permissions: ["account.write", "network.write"],
    connectedApps: ["github"],
    approval: { approved: true },
    idempotencyKey: "0123456789abcdef",
    verifyApproval: async () => true
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostic, {
    code: "GITHUB_ACTIONS_PERMISSION_REQUIRED",
    httpStatus: 403,
    provider: { endpoint: "GET /repos", responseHost: "api.github.com", bodyType: "json_error_message", message: "Not Found" }
  });
});


test("preserves provider diagnostics through the complete plan executor", async () => {
  const registry = createAgentActionRegistry({ timeoutMs: 1000 });
  registry.register({
    id: "github_read_file", appId: "github", name: "Read GitHub file",
    description: "Reads a repository file.", permissions: ["account.read", "network.read"],
    enabled: true, sideEffect: false, connectionRequired: true, outputClassification: "private",
    validateInput: input => input && input.path === "package.json" ? { path: input.path } : null,
    handler: async () => {
      const error = new Error("GitHub API request failed.");
      error.code = "GITHUB_API_HTTP_404";
      error.httpStatus = 404;
      throw error;
    }
  });
  const result = await executeAgentPlan({ steps: [
    { action: "github_read_file", input: { path: "package.json" } }
  ] }, registry, {
    connectedApps: ["github"],
    permissionsForAction: () => ["account.read", "network.read"]
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.results[0].diagnostic, {
    code: "GITHUB_API_HTTP_404",
    httpStatus: 404
  });
});

test("preserves exact GitHub file path and branch ref through plan diagnostics", async () => {
  const registry = createAgentActionRegistry({ timeoutMs: 1000 });
  registry.register({
    id: "github_read_file", appId: "github", name: "Read GitHub file",
    description: "Reads a repository file.", permissions: ["account.read", "network.read"],
    enabled: true, sideEffect: false, connectionRequired: true, outputClassification: "private",
    validateInput: input => input && input.path === "backend/worker.js"
      ? { path: input.path, ref: "preview/astra-neural-core-integration-2026-12-20" }
      : null,
    handler: async () => {
      const error = new Error("GitHub API request failed.");
      error.code = "GITHUB_API_HTTP_404";
      error.httpStatus = 404;
      error.githubDiagnostics = {
        endpoint: "GET /contents/backend/worker.js",
        resourcePath: "/repos/owner/repo/contents/backend/worker.js",
        requestedRef: "preview/astra-neural-core-integration-2026-12-20",
        responseHost: "api.github.com",
        message: "Not Found"
      };
      throw error;
    }
  });
  const result = await executeAgentPlan({ steps: [
    { action: "github_read_file", input: { path: "backend/worker.js" } }
  ] }, registry, {
    connectedApps: ["github"],
    permissionsForAction: () => ["account.read", "network.read"]
  });
  assert.equal(result.ok, false);
  assert.equal(result.results[0].diagnostic.provider.resourcePath, "/repos/owner/repo/contents/backend/worker.js");
  assert.equal(result.results[0].diagnostic.provider.requestedRef, "preview/astra-neural-core-integration-2026-12-20");
});


test("emits actual start and completion events for each executed agent step", async () => {
  const registry = makeRegistry();
  const progress = [];
  const result = await executeAgentPlan({
    steps: [{ action: "google_read_profile", input: {} }]
  }, registry, {
    connectedApps: ["google"],
    permissionsForAction: () => ["account.read"],
    onStep: async event => { progress.push(event); }
  });
  assert.equal(result.ok, true);
  assert.deepEqual(progress.map(event => ({
    action: event.action,
    appId: event.appId,
    status: event.status,
    stepIndex: event.stepIndex,
    totalSteps: event.totalSteps
  })), [
    { action: "google_read_profile", appId: "google", status: "started", stepIndex: 0, totalSteps: 1 },
    { action: "google_read_profile", appId: "google", status: "succeeded", stepIndex: 0, totalSteps: 1 }
  ]);
});
