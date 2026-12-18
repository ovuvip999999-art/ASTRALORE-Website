import test from "node:test";
import assert from "node:assert/strict";
import { createAgentActionRegistry, executeAgentPlan } from "./agent-runtime.mjs";
import { issueAgentApproval } from "./agent-approvals.mjs";
import { createAgentApprovalExecutionContext, validateAgentApprovalEnvelopes } from "./agent-approval-execution.mjs";

const userId = "123e4567-e89b-42d3-a456-426614174000";
function memoryStore() {
  const rows = [];
  return {
    rows,
    async create(row) { rows.push({ ...row }); },
    async consume(q) {
      const row = rows.find(x => x.token_hash === q.tokenHash && x.user_id === q.userId &&
        x.app_id === q.appId && x.action_id === q.actionId && x.input_hash === q.inputHash &&
        x.idempotency_key === q.idempotencyKey && !x.consumed_at && x.expires_at > q.now);
      if (!row) return false;
      row.consumed_at = q.now;
      return true;
    }
  };
}
function setup() {
  const registry = createAgentActionRegistry();
  let calls = 0;
  registry.register({
    id: "create_page", appId: "notion", name: "Create page", description: "Creates a page.",
    permissions: ["account.write"], enabled: true, sideEffect: true,
    connectionRequired: true, outputClassification: "private",
    validateInput: input => input && typeof input.title === "string" ? { title: input.title } : null,
    handler: async input => { calls++; return { created: input.title }; }
  });
  return { registry, calls: () => calls };
}
test("validates approval envelope against exact side-effect step", () => {
  const { registry } = setup();
  const plan = { steps: [{ action: "create_page", input: { title: "Hello" } }] };
  const item = { stepIndex: 0, approvalToken: "a".repeat(48), idempotencyKey: "k".repeat(32), appId: "notion", actionId: "create_page" };
  assert.equal(validateAgentApprovalEnvelopes([item], plan, registry.describe()).ok, true);
  assert.equal(validateAgentApprovalEnvelopes([{ ...item, appId: "google" }], plan, registry.describe()).ok, false);
  assert.equal(validateAgentApprovalEnvelopes([{ ...item, stepIndex: 1 }], plan, registry.describe()).ok, false);
  assert.equal(validateAgentApprovalEnvelopes([item, item], plan, registry.describe()).ok, false);
});
test("execution consumes exact approval once before side effect", async () => {
  const { registry, calls } = setup();
  const store = memoryStore(), input = { appId: "notion", actionId: "create_page", actionInput: { title: "Hello" } };
  const issued = await issueAgentApproval({ store, userId, input, tokenFactory: () => "t".repeat(48), idempotencyKeyFactory: () => "i".repeat(32) });
  const approvals = [{ stepIndex: 0, approvalToken: issued.approvalToken, idempotencyKey: issued.idempotencyKey, appId: "notion", actionId: "create_page" }];
  const context = createAgentApprovalExecutionContext({ store, userId, approvals });
  const plan = { steps: [{ action: "create_page", input: { title: "Hello" } }] };
  const options = { userId, connectedApps: ["notion"], permissionsForAction: () => ["account.write"], ...context };
  assert.equal((await executeAgentPlan(plan, registry, options)).ok, true);
  assert.equal(calls(), 1);
  assert.equal((await executeAgentPlan(plan, registry, options)).ok, false);
  assert.equal(calls(), 1);
});
test("missing approval fails closed without executing a side effect", async () => {
  const { registry, calls } = setup();
  const plan = { steps: [{ action: "create_page", input: { title: "Nope" } }] };
  const context = createAgentApprovalExecutionContext({ userId, approvals: [] });
  const result = await executeAgentPlan(plan, registry, {
    userId, connectedApps: ["notion"], permissionsForAction: () => ["account.write"], ...context
  });
  assert.equal(result.ok, false);
  assert.equal(calls(), 0);
});
