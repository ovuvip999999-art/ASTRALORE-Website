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


test("registers approved Google write actions with account.write and explicit approval", async () => {
  const registry = createAgentActionRegistry();
  const calls = [];
  registerGoogleAgentActions(registry, {
    enabledActions: new Set(["gmail_create_draft", "calendar_create_event"]),
    handlers: {
      gmailSearch: async () => ({}), calendarEvents: async () => ({}),
      gmailCreateDraft: async input => { calls.push(["draft", input]); return { status: "draft_created" }; },
      calendarCreateEvent: async input => { calls.push(["event", input]); return { status: "event_created" }; }
    }
  });
  const actions = registry.describe();
  assert.equal(actions.find(x => x.id === "gmail_create_draft").sideEffect, true);
  assert.deepEqual(actions.find(x => x.id === "gmail_create_draft").permissions, ["account.write"]);
  assert.equal(actions.find(x => x.id === "calendar_create_event").sideEffect, true);
  const plan = { steps: [{ action: "gmail_create_draft", input: { to: "a@example.test", subject: "Hi", body: "Draft" } }] };
  const denied = await executeAgentPlan(plan, registry, {
    connectedApps: ["google"], permissionsForAction: () => ["account.write"]
  });
  assert.equal(denied.ok, false);
  assert.equal(calls.length, 0);
  const approved = await executeAgentPlan(plan, registry, {
    connectedApps: ["google"], permissionsForAction: () => ["account.write"],
    approvalForStep: () => ({ approvalToken: "t".repeat(48) }),
    idempotencyKeyForStep: () => "i".repeat(32),
    verifyApproval: async () => true
  });
  assert.equal(approved.ok, true);
  assert.equal(calls.length, 1);
});
