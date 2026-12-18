# ASTRA Durable Agent Approvals

The durable approval primitive stores only a SHA-256 token hash and a SHA-256 hash of canonical action input. Each approval is bound to one authenticated user, app, action, and exact normalized input; default expiry is two minutes, with a five-minute hard maximum.

Consumption is a single conditional PostgREST PATCH constrained by token hash, user, app, action, input hash, unconsumed state, and expiry. The unique token hash and atomic update prevent replay and concurrent double-consumption. RLS is enabled; browser roles have no access and only the Worker service role can access records.

Exports: normalizeAgentApprovalRequest, createSupabaseAgentApprovalStore, issueAgentApproval, verifyAndConsumeAgentApproval.

Integration boundary: this PR adds and tests the durable store primitive only. Authenticated HTTP approval routes, a user confirmation UI, runtime callback wiring, and connected-app write adapters remain separate work. No write action is enabled by this PR.
