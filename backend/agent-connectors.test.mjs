import test from "node:test";
import assert from "node:assert/strict";
import { createAgentActionRegistry } from "./agent-runtime.mjs";
import { registerAgentConnectors } from "./agent-connectors.mjs";

function adapterAction(id, appId) {
  return {
    id, appId, name: id, description: "Test connector action.",
    permissions: ["account.read"], enabled: true, sideEffect: false,
    connectionRequired: true, outputClassification: "private",
    validateInput: input => input && Object.keys(input).length === 0 ? {} : null,
    handler: async () => ({ ok: true })
  };
}

test("loads multiple providers through the same connector contract", () => {
  const registry = createAgentActionRegistry();
  const loaded = registerAgentConnectors(registry, [
    { id: "google", register: (target) => target.register(adapterAction("google_read", "google")) },
    { id: "notion", register: (target) => target.register(adapterAction("notion_read", "notion")) },
    { id: "github", register: (target) => target.register(adapterAction("github_read", "github")) }
  ]);
  assert.deepEqual(loaded.map(item => item.id), ["google", "notion", "github"]);
  assert.deepEqual(registry.describe().map(item => item.appId), ["google", "notion", "github"]);
});

test("passes runtime context to provider adapters", () => {
  const registry = createAgentActionRegistry();
  const handlers = { marker: "context-value" };
  let received;
  registerAgentConnectors(registry, [{
    id: "notion",
    register: (target, context) => {
      received = context.handlers.marker;
      target.register(adapterAction("notion_read", "notion"));
    }
  }], { handlers });
  assert.equal(received, "context-value");
});

test("rejects invalid, duplicate, and cross-provider connector registrations", () => {
  const registry = createAgentActionRegistry();
  assert.throws(() => registerAgentConnectors(registry, [{ id: "Bad ID", register() {} }]));
  assert.throws(() => registerAgentConnectors(registry, [
    { id: "google", register: target => target.register(adapterAction("google_read", "google")) },
    { id: "google", register() {} }
  ]), /Duplicate/);
  assert.throws(() => registerAgentConnectors(registry, [{
    id: "google",
    register: target => target.register(adapterAction("notion_read", "notion"))
  }]), /outside its provider namespace/);
});

test("does not accept connectors that register no actions", () => {
  const registry = createAgentActionRegistry();
  assert.throws(() => registerAgentConnectors(registry, [{ id: "notion", register() {} }]), /no actions/);
});
