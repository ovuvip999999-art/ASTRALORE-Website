import test from "node:test";
import assert from "node:assert/strict";
import { createAgentActionRegistry, executeAgentPlan } from "./agent-runtime.mjs";
import { registerGoogleAgentActions } from "./google-agent-adapter.mjs";

test("registers Google read-only actions and keeps them disabled without user grants", async () => {
  const registry = createAgentActionRegistry();
  registerGoogleAgentActions(registry, {
    handlers: { gmailSearch: async () => ({ messages: [] }), calendarEvents: async () => ({ events: [] }) }
  });
  assert.equal(registry.describe().length, 0);
  const result = await executeAgentPlan({ steps: [{ action: "gmail_search", input: { query: "test" } }] }, registry);
  assert.equal(result.ok, false);
});

test("executes only enabled Google actions with account permission and a live connection", async () => {
  const registry = createAgentActionRegistry();
  let called = false;
  registerGoogleAgentActions(registry, {
    enabledActions: new Set(["gmail_search"]),
    handlers: {
      gmailSearch: async input => { called = true; return { query: input.query, messages: [] }; },
      calendarEvents: async () => ({ events: [] })
    }
  });
  const denied = await executeAgentPlan({ steps: [{ action: "gmail_search", input: { query: "test" } }] }, registry, {
    permissionsForAction: () => ["account.read"], connectedApps: []
  });
  assert.equal(denied.ok, false);
  const allowed = await executeAgentPlan({ steps: [{ action: "gmail_search", input: { query: "test" } }] }, registry, {
    permissionsForAction: () => ["account.read"], connectedApps: ["google"]
  });
  assert.equal(allowed.ok, true);
  assert.equal(called, true);
});

test("does not expose Google write actions", () => {
  const registry = createAgentActionRegistry();
  registerGoogleAgentActions(registry, {
    enabledActions: new Set(["gmail_search", "calendar_events"]),
    handlers: { gmailSearch: async () => ({}), calendarEvents: async () => ({}) }
  });
  assert.equal(registry.describe().some(action => action.sideEffect), false);
});
