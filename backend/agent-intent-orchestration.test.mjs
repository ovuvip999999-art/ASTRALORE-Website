import test from "node:test";
import assert from "node:assert/strict";
import { classifyAstraIntent } from "./intent-router.mjs";
import { createAgentActionRegistry, executeAgentPlan } from "./agent-runtime.mjs";

test("selected research agent role reaches the existing agent action runtime", async () => {
  const route = classifyAstraIntent("Research recent papers about battery recycling and find sources.");
  assert.equal(route.intent, "research");
  assert.equal(route.workflow, "research");
  assert.deepEqual(route.agents, ["research"]);

  let received;
  const registry = createAgentActionRegistry();
  registry.register({
    id: "research_search",
    appId: "research",
    name: "Search research sources",
    description: "Searches a public research index.",
    permissions: ["network.read"],
    enabled: true,
    sideEffect: false,
    connectionRequired: false,
    outputClassification: "public",
    validateInput: input => typeof input.query === "string" ? { query: input.query } : null,
    handler: async (_input, context) => {
      received = { intent: context.intent, workflow: context.workflow, agentRoles: context.agentRoles };
      return { sources: 2 };
    }
  });

  const result = await executeAgentPlan(
    { steps: [{ action: "research_search", input: { query: "battery recycling" } }] },
    registry,
    {
      permissionsForAction: () => ["network.read"],
      intent: route.intent,
      workflow: route.workflow,
      agentRoles: route.agents
    }
  );

  assert.equal(result.ok, true);
  assert.deepEqual(received, { intent: "research", workflow: "research", agentRoles: ["research"] });
  assert.deepEqual(result.intentRoute, { intent: "research", workflow: "research", agentRoles: ["research"] });
});

test("connected-app routing preserves the integration role for approved action execution", async () => {
  const route = classifyAstraIntent("Search my Gmail for the latest invoice.");
  assert.equal(route.intent, "connected_app");
  assert.equal(route.approval, "explicit_per_action");
  assert.deepEqual(route.agents, ["integration"]);
});
