import { verifyAndConsumeAgentApproval } from "./agent-approvals.mjs";

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const IDEMPOTENCY = /^[A-Za-z0-9_-]{16,128}$/;

export function validateAgentApprovalEnvelopes(value, plan, actions) {
  if (value === undefined) value = [];
  if (!Array.isArray(value) || value.length > 5 ||
      !plan || !Array.isArray(plan.steps) || !Array.isArray(actions)) {
    return { ok: false, error: "Agent approval details are invalid." };
  }
  const actionMap = new Map(actions.map(action => [action.id, action]));
  const seen = new Set();
  const approvals = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        Object.keys(item).sort().join(",") !== "actionId,appId,approvalToken,idempotencyKey,stepIndex" ||
        !Number.isInteger(item.stepIndex) || item.stepIndex < 0 ||
        item.stepIndex >= plan.steps.length || seen.has(item.stepIndex) ||
        typeof item.approvalToken !== "string" || !TOKEN.test(item.approvalToken) ||
        typeof item.idempotencyKey !== "string" || !IDEMPOTENCY.test(item.idempotencyKey) ||
        typeof item.appId !== "string" || typeof item.actionId !== "string") {
      return { ok: false, error: "Agent approval details are invalid." };
    }
    const step = plan.steps[item.stepIndex];
    const action = actionMap.get(step?.action);
    if (!action || !action.sideEffect || item.actionId !== action.id || item.appId !== action.appId) {
      return { ok: false, error: "Approval does not match a side-effecting action in this plan." };
    }
    seen.add(item.stepIndex);
    approvals.push(Object.freeze({
      stepIndex: item.stepIndex,
      approvalToken: item.approvalToken,
      idempotencyKey: item.idempotencyKey,
      appId: item.appId,
      actionId: item.actionId
    }));
  }
  return { ok: true, approvals };
}

export function createAgentApprovalExecutionContext({
  store,
  userId,
  approvals = [],
  verifyAndConsume = verifyAndConsumeAgentApproval
} = {}) {
  const byStep = new Map(approvals.map(item => [item.stepIndex, item]));
  const approvalForStep = (stepIndex, actionId) => {
    const item = byStep.get(stepIndex);
    return item && item.actionId === actionId ? item : null;
  };
  return Object.freeze({
    approvalForStep,
    idempotencyKeyForStep(stepIndex, actionId) {
      const item = byStep.get(stepIndex);
      return item && item.actionId === actionId ? item.idempotencyKey : undefined;
    },
    async verifyApproval({ actionId, appId, input, approval, idempotencyKey }) {
      if (!store || !approval || approval.actionId !== actionId ||
          approval.appId !== appId || approval.idempotencyKey !== idempotencyKey) return false;
      return await verifyAndConsume({
        store, userId, actionId, appId, input,
        approvalToken: approval.approvalToken,
        idempotencyKey
      }) === true;
    }
  });
}
